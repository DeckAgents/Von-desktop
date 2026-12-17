import type {
  EnvironmentId,
  MarketplaceSkillItem,
  SkillImportPreviewResult,
  SkillMarketplaceCategory,
  SkillScope,
  SkillSummary,
} from "@deckcode/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  Code2Icon,
  CpuIcon,
  FileTextIcon,
  FolderGit2Icon,
  GlobeIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  ScaleIcon,
  ShieldCheckIcon,
  Trash2Icon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { customizeAtoms, unwrapCommandResult } from "../../state/customize";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { SkillPermissionDialog } from "./SkillPermissionDialog";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { MenuItem, MenuSeparator } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { EmptyCard, ListRow } from "../page-kit";

const SCOPE_ORDER: ReadonlyArray<SkillScope> = ["global", "project", "builtin"];

const MARKETPLACE_CATEGORY_ORDER: ReadonlyArray<SkillMarketplaceCategory> = [
  "software",
  "design",
  "token_saving",
  "law",
  "docs_writing",
  "data_ai",
  "security",
  "other",
];

const DEFAULT_VISIBLE_PER_SECTION = 6;
const MAX_SEARCH_VISIBLE_PER_SECTION = 24;
const FEATURED_SKILL_NAMES = [
  "frontend-design",
  "figma-implement-design",
  "vercel-optimize",
  "huggingface-datasets",
  "supabase-postgres-best-practices",
  "code-improver",
] as const;
const TILE_ROTATIONS = [
  "-rotate-6 translate-y-1",
  "rotate-3 -translate-y-2",
  "-rotate-3 translate-y-2",
  "rotate-6 -translate-y-1",
  "-rotate-6 translate-y-1",
  "rotate-3 translate-y-2",
] as const;

function getMarketplaceCategoryLabel(
  gt: ReturnType<typeof useGT>,
  category: SkillMarketplaceCategory,
): string {
  switch (category) {
    case "software":
      return gt("Software Engineering & DevOps");
    case "design":
      return gt("Design, UI & Media");
    case "token_saving":
      return gt("Token Saving & Context");
    case "law":
      return gt("Law, Compliance & Finance");
    case "docs_writing":
      return gt("Docs, Knowledge & Writing");
    case "data_ai":
      return gt("Data, Research & AI");
    case "security":
      return gt("Security & Auditing");
    case "other":
      return gt("Productivity & More");
  }
}

function MarketplaceCategoryIcon({ category }: { readonly category: SkillMarketplaceCategory }) {
  const cls = "size-7 shrink-0 text-muted-foreground";
  switch (category) {
    case "software":
      return <Code2Icon className={cls} />;
    case "design":
      return <PaletteIcon className={cls} />;
    case "token_saving":
      return <ZapIcon className={cls} />;
    case "law":
      return <ScaleIcon className={cls} />;
    case "docs_writing":
      return <FileTextIcon className={cls} />;
    case "data_ai":
      return <CpuIcon className={cls} />;
    case "security":
      return <ShieldCheckIcon className={cls} />;
    case "other":
      return <BotIcon className={cls} />;
  }
}

function getScopeMeta(
  gt: ReturnType<typeof useGT>,
  scope: SkillScope,
): { readonly label: string; readonly subtitle: string } {
  switch (scope) {
    case "global":
      return {
        label: gt("Global Skills"),
        subtitle: gt("Available across all workspaces from ~/.agents/skills and ~/.claude/skills."),
      };
    case "project":
      return {
        label: gt("Project Skills"),
        subtitle: gt("Scoped to the current repository under .agents/skills."),
      };
    case "builtin":
      return {
        label: gt("Built-in Skills"),
        subtitle: gt("Pre-installed Von capabilities."),
      };
  }
}

function SkillScopeIcon({ scope }: { readonly scope: SkillScope }) {
  if (scope === "global") return <GlobeIcon className="size-7 shrink-0 text-muted-foreground" />;
  if (scope === "project")
    return <FolderGit2Icon className="size-7 shrink-0 text-muted-foreground" />;
  return <WrenchIcon className="size-7 shrink-0 text-muted-foreground" />;
}

function SkillRow({
  skill,
  onToggle,
  onEdit,
  onDelete,
}: {
  readonly skill: SkillSummary;
  readonly onToggle: (skill: SkillSummary, enabled: boolean) => void;
  readonly onEdit: (skill: SkillSummary) => void;
  readonly onDelete: (skill: SkillSummary) => void;
}) {
  const gt = useGT();

  return (
    <ListRow
      icon={<SkillScopeIcon scope={skill.scope} />}
      title={skill.name}
      badge={
        <Badge size="sm" variant="outline">
          <span className="capitalize">{skill.source}</span>
        </Badge>
      }
      menu={{
        label: gt("Manage {name}", { name: skill.name }),
        items: (
          <>
            <MenuItem onClick={() => onEdit(skill)}>
              <PencilIcon className="size-3.5" />
              <span>
                <T>Edit SKILL.md</T>
              </span>
            </MenuItem>
            {skill.scope !== "builtin" ? (
              <>
                <MenuSeparator />
                <MenuItem variant="destructive" onClick={() => onDelete(skill)}>
                  <Trash2Icon className="size-3.5" />
                  <span>
                    <T>Delete</T>
                  </span>
                </MenuItem>
              </>
            ) : null}
          </>
        ),
      }}
      meta={skill.description || gt("No description provided.")}
      trailing={
        <Switch
          aria-label={gt("Toggle {name}", { name: skill.name })}
          checked={skill.enabled}
          size="sm"
          onCheckedChange={(checked) => onToggle(skill, checked)}
        />
      }
    />
  );
}

function SkillCreatorLogo({
  skill,
  sizeClass = "size-8",
}: {
  readonly skill: Pick<MarketplaceSkillItem, "name" | "author" | "repo" | "category">;
  readonly sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  const owner = skill.repo.split("/")[0]?.trim();

  if (!owner || failed) {
    return <MarketplaceCategoryIcon category={skill.category} />;
  }

  return (
    <img
      alt={skill.author || owner}
      className={`${sizeClass} shrink-0 rounded-md object-contain`}
      loading="lazy"
      src={`https://github.com/${encodeURIComponent(owner)}.png?size=64`}
      onError={() => setFailed(true)}
    />
  );
}

function MarketplaceSkillRow({
  skill,
  busy,
  onInstall,
  onPreview,
}: {
  readonly skill: MarketplaceSkillItem;
  readonly busy: boolean;
  readonly onInstall: (skill: MarketplaceSkillItem, scope: "global" | "project") => void;
  readonly onPreview: (skill: MarketplaceSkillItem) => void;
}) {
  const gt = useGT();

  return (
    <div className="group flex items-center justify-between gap-3.5 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/35">
      <div
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5"
        role="button"
        tabIndex={0}
        onClick={() => onPreview(skill)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPreview(skill);
          }
        }}
      >
        <SkillCreatorLogo skill={skill} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium text-foreground text-sm">{skill.name}</span>
            {skill.installed ? (
              <Badge size="sm" variant={skill.sourceUrl ? "secondary" : "outline"}>
                {skill.sourceUrl ? <T>Verified</T> : <T>Unverified</T>}
              </Badge>
            ) : null}
          </div>
          <p className="truncate text-muted-foreground text-xs">
            {skill.description || gt("No description provided.")}
          </p>
        </div>
      </div>

      {skill.installed ? (
        <span
          aria-label={gt("Installed")}
          className="flex size-8 shrink-0 items-center justify-center text-muted-foreground"
        >
          <CheckIcon className="size-4" />
        </span>
      ) : (
        <Button
          aria-label={gt("Install {name}", { name: skill.name })}
          disabled={busy}
          size="icon-sm"
          variant="ghost"
          onClick={() => onInstall(skill, "global")}
        >
          {busy ? <Spinner className="size-4" /> : <PlusIcon className="size-4" />}
        </Button>
      )}
    </div>
  );
}

export function SkillsTab({
  environmentId,
  searchQuery,
}: {
  readonly environmentId: EnvironmentId;
  readonly searchQuery: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const activeProjectPath = projects[0]?.workspaceRoot;

  const query = useEnvironmentQuery(
    customizeAtoms.skillsList({
      environmentId,
      input: activeProjectPath ? { projectPath: activeProjectPath } : {},
    }),
  );

  const marketplaceQuery = useEnvironmentQuery(
    customizeAtoms.skillsMarketplaceList({
      environmentId,
      input: activeProjectPath ? { projectPath: activeProjectPath } : {},
    }),
  );

  const readCmd = useAtomCommand(customizeAtoms.readSkill, { label: "read skill" });
  const createCmd = useAtomCommand(customizeAtoms.createSkill, { label: "create skill" });
  const updateCmd = useAtomCommand(customizeAtoms.updateSkill, { label: "update skill" });
  const toggleCmd = useAtomCommand(customizeAtoms.toggleSkill, { label: "toggle skill" });
  const importCmd = useAtomCommand(customizeAtoms.importSkill, { label: "import skill" });
  const deleteCmd = useAtomCommand(customizeAtoms.deleteSkill, { label: "delete skill" });

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillName, setSkillName] = useState("");
  const [skillDescription, setSkillDescription] = useState("");
  const [skillScope, setSkillScope] = useState<"global" | "project">("global");
  const [skillBody, setSkillBody] = useState("");
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importScope, setImportScope] = useState<"global" | "project">("global");
  const [importPreview, setImportPreview] = useState<SkillImportPreviewResult | null>(null);
  const [importing, setImporting] = useState(false);

  const [busyMarketplaceIds, setBusyMarketplaceIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pendingInstall, setPendingInstall] = useState<{
    readonly skill: MarketplaceSkillItem;
    readonly scope: "global" | "project";
  } | null>(null);
  const [expandedCategories, setExpandedCategories] = useState<
    ReadonlySet<SkillMarketplaceCategory>
  >(() => new Set());
  const [featuredId, setFeaturedId] = useState<string | null>(null);
  const [panelFadingOut, setPanelFadingOut] = useState(false);
  const featuredTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- clears the featured transition timer on unmount so it cannot fire after the panel is gone.
  useEffect(() => {
    return () => {
      if (featuredTransitionTimerRef.current) {
        clearTimeout(featuredTransitionTimerRef.current);
      }
    };
  }, []);

  const skills = query.data?.skills ?? [];
  const marketplaceSkills = marketplaceQuery.data?.skills ?? [];

  const featuredSkills = (() => {
    const picked = FEATURED_SKILL_NAMES.map((name) =>
      marketplaceSkills.find((s) => s.name.toLowerCase() === name),
    ).filter((item): item is MarketplaceSkillItem => item !== undefined);
    if (picked.length >= 6) return picked.slice(0, 6);
    const seen = new Set(picked.map((p) => p.id));
    for (const s of marketplaceSkills) {
      if (picked.length >= 6) break;
      if (!seen.has(s.id)) {
        seen.add(s.id);
        picked.push(s);
      }
    }
    return picked;
  })();

  const activeFeatured =
    (featuredId ? featuredSkills.find((s) => s.id === featuredId) : undefined) ??
    featuredSkills[0] ??
    null;

  const switchFeaturedTo = (nextId: string) => {
    if (nextId === activeFeatured?.id) return;
    if (featuredTransitionTimerRef.current) {
      clearTimeout(featuredTransitionTimerRef.current);
    }
    setPanelFadingOut(true);
    featuredTransitionTimerRef.current = setTimeout(() => {
      setFeaturedId(nextId);
      setPanelFadingOut(false);
      featuredTransitionTimerRef.current = null;
    }, 180);
  };

  const needle = searchQuery.trim().toLowerCase();
  const filteredSkills = skills.filter((skill) => {
    if (!needle) return true;
    return (
      skill.name.toLowerCase().includes(needle) || skill.description.toLowerCase().includes(needle)
    );
  });

  const groupedSections = SCOPE_ORDER.map((scope) => ({
    scope,
    items: filteredSkills.filter((skill) => skill.scope === scope),
  })).filter((section) => section.items.length > 0);

  const filteredMarketplace = marketplaceSkills.filter((skill) => {
    if (!needle) return true;
    return (
      skill.name.toLowerCase().includes(needle) ||
      skill.description.toLowerCase().includes(needle) ||
      skill.author.toLowerCase().includes(needle) ||
      skill.repo.toLowerCase().includes(needle) ||
      skill.tags.some((t) => t.toLowerCase().includes(needle))
    );
  });

  const marketplaceSections = MARKETPLACE_CATEGORY_ORDER.map((category) => ({
    category,
    items: filteredMarketplace.filter((skill) => skill.category === category),
  })).filter((section) => section.items.length > 0);

  const openCreateManual = () => {
    setEditingSkillId(null);
    setSkillName("");
    setSkillDescription("");
    setSkillScope("global");
    setSkillBody(
      "# Instructions\n\nDescribe step-by-step how the agent should perform this skill.",
    );
    setEditorOpen(true);
  };

  const openEditSkill = async (skill: SkillSummary) => {
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await readCmd({
        environmentId,
        input: {
          skillId: skill.id,
          ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    const detail = res.value;
    setEditingSkillId(detail.id);
    setSkillName(detail.name);
    setSkillDescription(detail.description);
    setSkillScope(detail.scope === "project" ? "project" : "global");
    setSkillBody(detail.body);
    setEditorOpen(true);
  };

  const handleSaveSkill = async () => {
    if (!skillName.trim()) return;
    setSaving(true);
    setErrorMessage(null);
    const res = unwrapCommandResult(
      editingSkillId
        ? await updateCmd({
            environmentId,
            input: {
              skillId: editingSkillId,
              name: skillName.trim(),
              description: skillDescription.trim(),
              body: skillBody,
              ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
            },
          })
        : await createCmd({
            environmentId,
            input: {
              name: skillName.trim(),
              description: skillDescription.trim(),
              scope: skillScope,
              body: skillBody,
              ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
            },
          }),
    );
    setSaving(false);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    setEditorOpen(false);
  };

  const handleCreateWithAgent = () => {
    const prompt =
      "Help me create a new reusable Von skill. Ask me 2-3 quick questions about what workflow I want to automate, which connected apps it should use, and whether it should be global or project-scoped, then use skills_create to save it.";
    void navigate({
      href: `/new?prompt=${encodeURIComponent(prompt)}`,
    });
  };

  const handlePreviewImport = async () => {
    if (!importUrl.trim()) return;
    setImporting(true);
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await importCmd({
        environmentId,
        input: {
          url: importUrl.trim(),
          scope: importScope,
          confirm: false,
          ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    setImporting(false);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    setImportPreview(res.value);
  };

  const handleConfirmImport = async () => {
    if (!importUrl.trim()) return;
    setImporting(true);
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await importCmd({
        environmentId,
        input: {
          url: importUrl.trim(),
          scope: importScope,
          confirm: true,
          ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    setImporting(false);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    setImportOpen(false);
    setImportUrl("");
    setImportPreview(null);
  };

  const handleToggle = async (skill: SkillSummary, enabled: boolean) => {
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await toggleCmd({ environmentId, input: { skillId: skill.id, enabled } }),
    );
    if (!res.ok) setErrorMessage(res.message);
  };

  const handleDelete = async (skill: SkillSummary) => {
    setErrorMessage(null);
    const res = unwrapCommandResult(
      await deleteCmd({
        environmentId,
        input: {
          skillId: skill.id,
          ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    if (!res.ok) setErrorMessage(res.message);
  };

  const handleMarketplaceInstall = (skill: MarketplaceSkillItem, scope: "global" | "project") => {
    setErrorMessage(null);
    setPendingInstall({ skill, scope });
  };

  const handleConfirmMarketplaceInstall = async () => {
    if (!pendingInstall) return;
    const { skill, scope } = pendingInstall;
    setErrorMessage(null);
    setBusyMarketplaceIds((prev) => new Set(prev).add(skill.id));
    const res = unwrapCommandResult(
      await importCmd({
        environmentId,
        input: {
          url: skill.sourceUrl,
          scope,
          confirm: true,
          ...(scope === "project" && activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    setBusyMarketplaceIds((prev) => {
      const next = new Set(prev);
      next.delete(skill.id);
      return next;
    });
    setPendingInstall(null);
    if (!res.ok) {
      setErrorMessage(res.message);
    }
  };

  const handleMarketplacePreview = async (skill: MarketplaceSkillItem) => {
    setErrorMessage(null);
    setImportUrl(skill.sourceUrl);
    setImportScope("global");
    setImportPreview(null);
    setImportOpen(true);
    setImporting(true);
    const res = unwrapCommandResult(
      await importCmd({
        environmentId,
        input: {
          url: skill.sourceUrl,
          scope: "global",
          confirm: false,
          ...(activeProjectPath ? { projectPath: activeProjectPath } : {}),
        },
      }),
    );
    setImporting(false);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    setImportPreview(res.value);
  };

  const toggleExpandCategory = (category: SkillMarketplaceCategory) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {errorMessage ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
          {errorMessage}
        </div>
      ) : null}

      {needle.length === 0 && activeFeatured ? (
        <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-border/80 bg-card/60 md:h-52 md:grid-cols-12">
          <div className="customize-hero-backdrop relative flex min-h-48 items-center justify-center overflow-hidden p-6 md:col-span-6 md:h-full">
            <div className="grid grid-cols-3 gap-4">
              {featuredSkills.map((skill, index) => {
                const isActive = skill.id === activeFeatured.id;
                const tiltClass = TILE_ROTATIONS[index % TILE_ROTATIONS.length];
                return (
                  <div
                    key={skill.id}
                    className="customize-tile-float"
                    style={{ animationDelay: `${index * 0.45}s` }}
                  >
                    <button
                      aria-label={skill.name}
                      className={`relative flex size-14 items-center justify-center rounded-2xl border bg-background p-3 shadow-md transition-transform duration-200 ease-out hover:scale-105 ${tiltClass} ${
                        isActive
                          ? "scale-105 border-transparent"
                          : "border-border/60 opacity-80 hover:opacity-100"
                      }`}
                      type="button"
                      onClick={() => switchFeaturedTo(skill.id)}
                    >
                      {isActive ? (
                        <svg
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-0.5 size-[calc(100%+4px)] text-primary"
                          viewBox="0 0 60 60"
                        >
                          <rect
                            key={activeFeatured.id}
                            className="customize-orbit-rect"
                            fill="none"
                            height="56"
                            pathLength={100}
                            rx="16"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeWidth="2.5"
                            width="56"
                            x="2"
                            y="2"
                            onAnimationEnd={() => {
                              const currentIdx = featuredSkills.findIndex(
                                (item) => item.id === activeFeatured.id,
                              );
                              const nextSkill =
                                featuredSkills[(currentIdx + 1) % featuredSkills.length];
                              if (nextSkill) switchFeaturedTo(nextSkill.id);
                            }}
                          />
                        </svg>
                      ) : null}
                      <SkillCreatorLogo skill={skill} sizeClass="size-8" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className={`customize-panel-fade flex flex-col justify-center gap-3 p-6 md:col-span-6 md:h-full ${
              panelFadingOut ? "translate-y-2 opacity-0" : "translate-y-0 opacity-100"
            }`}
          >
            <div className="text-xs font-medium text-muted-foreground">
              <T>Featured</T>
            </div>
            <div className="truncate text-xl font-semibold tracking-tight text-foreground">
              {activeFeatured.name}
            </div>
            <p className="line-clamp-2 min-h-[2.85rem] text-sm leading-relaxed text-muted-foreground">
              {activeFeatured.description}
            </p>
            <div className="mt-1 flex items-center gap-2">
              {activeFeatured.installed ? (
                <Badge size="sm" variant="secondary">
                  <CheckIcon className="mr-1 size-3" />
                  <span>
                    <T>Installed</T>
                  </span>
                </Badge>
              ) : (
                <Button
                  disabled={busyMarketplaceIds.has(activeFeatured.id)}
                  size="sm"
                  onClick={() => handleMarketplaceInstall(activeFeatured, "global")}
                >
                  {busyMarketplaceIds.has(activeFeatured.id) ? (
                    <>
                      <Spinner className="size-3.5" />
                      <span>
                        <T>Installing</T>
                      </span>
                    </>
                  ) : (
                    <>
                      <PlusIcon className="size-3.5" />
                      <span>
                        <T>Install</T>
                      </span>
                    </>
                  )}
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleMarketplacePreview(activeFeatured)}
              >
                <T>Details</T>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {query.isPending && skills.length === 0 ? (
        <div className="flex items-center justify-center py-8 text-muted-foreground text-sm">
          <Spinner className="mr-2 size-4" />
          <span>
            <T>Scanning installed skills...</T>
          </span>
        </div>
      ) : groupedSections.length === 0 && marketplaceSections.length === 0 ? (
        <EmptyCard
          message={<T>No skills found.</T>}
          actions={
            <>
              <Button size="sm" onClick={handleCreateWithAgent}>
                <BotIcon className="size-3.5" />
                <span>
                  <T>Create with Agent</T>
                </span>
              </Button>
              <Button size="sm" variant="outline" onClick={openCreateManual}>
                <span>
                  <T>Create Manually</T>
                </span>
              </Button>
            </>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          {groupedSections.map((section) => {
            const meta = getScopeMeta(gt, section.scope);
            return (
              <section key={section.scope} className="flex flex-col gap-3">
                <div className="flex items-baseline gap-2">
                  <h2 className="font-semibold text-base tracking-tight text-foreground">
                    {meta.label}
                  </h2>
                  <span className="text-xs text-muted-foreground">({section.items.length})</span>
                </div>

                <div className="grid grid-cols-1 gap-x-10 gap-y-2 md:grid-cols-2">
                  {section.items.map((skill) => (
                    <SkillRow
                      key={skill.id}
                      skill={skill}
                      onDelete={handleDelete}
                      onEdit={openEditSkill}
                      onToggle={handleToggle}
                    />
                  ))}
                </div>
              </section>
            );
          })}

          {marketplaceQuery.isPending && marketplaceSkills.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground text-sm">
              <Spinner className="mr-2 size-4" />
              <span>
                <T>Loading skill marketplace...</T>
              </span>
            </div>
          ) : (
            marketplaceSections.map((section) => {
              const label = getMarketplaceCategoryLabel(gt, section.category);
              const isSearching = needle.length > 0;
              const isExpanded = expandedCategories.has(section.category);
              const visibleItems = isExpanded
                ? section.items
                : section.items.slice(
                    0,
                    isSearching ? MAX_SEARCH_VISIBLE_PER_SECTION : DEFAULT_VISIBLE_PER_SECTION,
                  );
              const remainingCount = section.items.length - visibleItems.length;

              return (
                <section key={section.category} className="flex flex-col gap-3">
                  <div className="flex items-baseline gap-2">
                    <h2 className="font-semibold text-base tracking-tight text-foreground">
                      {label}
                    </h2>
                    <span className="text-xs text-muted-foreground">({section.items.length})</span>
                  </div>

                  <div className="grid grid-cols-1 gap-x-10 gap-y-2 md:grid-cols-2">
                    {visibleItems.map((skill) => (
                      <MarketplaceSkillRow
                        key={skill.id}
                        busy={busyMarketplaceIds.has(skill.id)}
                        skill={skill}
                        onInstall={handleMarketplaceInstall}
                        onPreview={handleMarketplacePreview}
                      />
                    ))}
                  </div>

                  {!isSearching && section.items.length > DEFAULT_VISIBLE_PER_SECTION ? (
                    <div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => toggleExpandCategory(section.category)}
                      >
                        {remainingCount > 0 ? (
                          <>
                            <PlusIcon className="size-3.5" />
                            <span>{gt("See {count} more", { count: remainingCount })}</span>
                          </>
                        ) : (
                          <span>
                            <T>Show less</T>
                          </span>
                        )}
                      </Button>
                    </div>
                  ) : null}
                </section>
              );
            })
          )}
        </div>
      )}

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingSkillId ? <T>Edit Skill</T> : <T>Create Skill</T>}</DialogTitle>
            <DialogDescription>
              <T>
                Skills are saved as standard SKILL.md folders and automatically available to agents.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="skill-name">
                    <T>Name</T>
                  </Label>
                  <Input
                    id="skill-name"
                    placeholder={gt("e.g. morning-inbox-triage")}
                    value={skillName}
                    onChange={(e) => setSkillName(e.target.value)}
                  />
                </div>
                {!editingSkillId ? (
                  <div className="flex flex-col gap-1.5">
                    <Label>
                      <T>Scope</T>
                    </Label>
                    <Select
                      value={skillScope}
                      onValueChange={(value) => {
                        if (value === "global" || value === "project") setSkillScope(value);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="global">
                          <T>Global (~/.agents/skills)</T>
                        </SelectItem>
                        <SelectItem disabled={!activeProjectPath} value="project">
                          <T>Current Project (.agents/skills)</T>
                        </SelectItem>
                      </SelectPopup>
                    </Select>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="skill-desc">
                  <T>Description (when the agent should use it)</T>
                </Label>
                <Input
                  id="skill-desc"
                  placeholder={gt("Summarize unread Gmail threads and create Linear tasks...")}
                  value={skillDescription}
                  onChange={(e) => setSkillDescription(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="skill-body">
                  <T>Instructions (SKILL.md body)</T>
                </Label>
                <Textarea
                  id="skill-body"
                  rows={12}
                  value={skillBody}
                  onChange={(e) => setSkillBody(e.target.value)}
                />
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button disabled={saving || !skillName.trim()} onClick={handleSaveSkill}>
              {saving ? <T>Saving...</T> : <T>Save Skill</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              <T>Import Skill from GitHub / URL</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Paste a GitHub repo, folder URL, or direct link to a SKILL.md file to preview before
                installing.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="skill-import-url">
                  <T>Skill URL</T>
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="skill-import-url"
                    placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                  />
                  <Button
                    disabled={importing || !importUrl.trim()}
                    variant="outline"
                    onClick={handlePreviewImport}
                  >
                    {importing ? <T>Loading...</T> : <T>Preview</T>}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>Install Scope</T>
                </Label>
                <Select
                  value={importScope}
                  onValueChange={(value) => {
                    if (value === "global" || value === "project") setImportScope(value);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="global">
                      <T>Global (~/.agents/skills)</T>
                    </SelectItem>
                    <SelectItem disabled={!activeProjectPath} value="project">
                      <T>Current Project (.agents/skills)</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
              {importPreview ? (
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <div className="font-medium text-sm">{importPreview.name}</div>
                  {importPreview.description ? (
                    <p className="mt-0.5 text-muted-foreground text-xs">
                      {importPreview.description}
                    </p>
                  ) : null}
                  <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded bg-background/80 p-2 font-mono text-2xs">
                    {importPreview.rawContent}
                  </pre>
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>
              <T>Cancel</T>
            </Button>
            <Button disabled={importing || !importPreview} onClick={handleConfirmImport}>
              {importing ? <T>Installing...</T> : <T>Install Skill</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      <SkillPermissionDialog
        environmentId={environmentId}
        skill={
          pendingInstall
            ? {
                name: pendingInstall.skill.name,
                description: pendingInstall.skill.description,
                author: pendingInstall.skill.author,
                sourceUrl: pendingInstall.skill.sourceUrl,
              }
            : null
        }
        installing={pendingInstall ? busyMarketplaceIds.has(pendingInstall.skill.id) : false}
        onConfirmInstall={() => void handleConfirmMarketplaceInstall()}
        onClose={() => setPendingInstall(null)}
      />
    </div>
  );
}
