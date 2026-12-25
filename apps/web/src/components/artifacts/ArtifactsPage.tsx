import { formatAttachmentSize } from "@von/client-runtime/state/attachments";
import type { EnvironmentId, GeneratedDocument, ProjectId } from "@von/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useDocumentFileActions } from "../../chat-side/panel/useDocumentFileActions";
import { cn } from "../../lib/utils";
import { chatDocumentsList, deleteChatDocument } from "../../state/chatDocuments";
import { unwrapCommandResult } from "../../state/customize";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  EmptyCard,
  HeroCard,
  ListRow,
  PageHeading,
  PageShell,
  PillTabs,
  SearchField,
  SectionHeading,
} from "../page-kit";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { MenuItem, MenuSeparator } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import {
  fallbackWorkspaceRootFromAbsolutePath,
  formatArtifactCreatedTime,
  groupArtifactsByContainer,
  type ArtifactCategory,
} from "./artifactsPage.logic";

const DEFAULT_VISIBLE_PER_SECTION = 6;

export interface ArtifactsSearch {
  readonly tab?: ArtifactCategory;
}

interface FileIconPalette {
  readonly fill: string;
  readonly fold: string;
  readonly kind: "doc" | "pdf" | "slides" | "sheet" | "md" | "html" | "zip";
}

function getFileIconPalette(format: GeneratedDocument["format"]): FileIconPalette {
  switch (format) {
    case "docx":
    case "doc":
    case "rtf":
    case "odt":
      return { fill: "#2B7DE9", fold: "#185ABC", kind: "doc" };
    case "pdf":
      return { fill: "#E5484D", fold: "#B91C1C", kind: "pdf" };
    case "pptx":
    case "ppt":
    case "odp":
      return { fill: "#EB6B2C", fold: "#C2410C", kind: "slides" };
    case "xlsx":
    case "xls":
    case "csv":
    case "ods":
      return { fill: "#22A06B", fold: "#15803D", kind: "sheet" };
    case "md":
      return { fill: "#7C5CFF", fold: "#5B3FD9", kind: "md" };
    case "html":
      return { fill: "#0EA5E9", fold: "#0369A1", kind: "html" };
    case "zip":
      return { fill: "#D97706", fold: "#B45309", kind: "zip" };
  }
}

function ArtifactFileIcon({
  format,
  className = "size-8 shrink-0",
}: {
  readonly format: GeneratedDocument["format"];
  readonly className?: string;
}) {
  const { fill, fold, kind } = getFileIconPalette(format);

  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" className={className}>
      {/* Document body with folded top-right corner */}
      <path
        d="M7 3.5C5.619 3.5 4.5 4.619 4.5 6v20c0 1.381 1.119 2.5 2.5 2.5h18c1.381 0 2.5-1.119 2.5-2.5V11L20 3.5H7Z"
        fill={fill}
      />
      {/* Folded corner flap */}
      <path d="M20 3.5V9c0 1.105.895 2 2 2h5.5L20 3.5Z" fill={fold} />

      {/* Format-specific inner glyph */}
      {kind === "doc" ? (
        <g
          className="text-white"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          opacity="0.94"
        >
          <path d="M9.5 14.5h13" />
          <path d="M9.5 18.5h13" />
          <path d="M9.5 22.5h8.5" />
        </g>
      ) : kind === "pdf" ? (
        <g className="text-white" fill="currentColor" opacity="0.95">
          <rect
            x="8.5"
            y="15.5"
            width="15"
            height="7"
            rx="1.75"
            fill="currentColor"
            fillOpacity="0.22"
          />
          <text
            x="16"
            y="20.7"
            textAnchor="middle"
            fontSize="6.2"
            fontWeight="700"
            fontFamily="system-ui, -apple-system, sans-serif"
            letterSpacing="0.4"
            fill="currentColor"
          >
            PDF
          </text>
        </g>
      ) : kind === "slides" ? (
        <g
          className="text-white"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.94"
        >
          <rect
            x="9"
            y="14"
            width="14"
            height="9"
            rx="1.5"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M12.5 18.5h7" />
          <path d="M12.5 21h4.5" />
        </g>
      ) : kind === "sheet" ? (
        <g className="text-white" stroke="currentColor" strokeWidth="1.4" opacity="0.94">
          <rect
            x="9"
            y="14"
            width="14"
            height="9.5"
            rx="1.5"
            fill="currentColor"
            fillOpacity="0.14"
          />
          <path d="M9 17.5h14" />
          <path d="M9 20.5h14" />
          <path d="M14.5 14v9.5" />
        </g>
      ) : kind === "md" ? (
        <g
          className="text-white"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.94"
        >
          <path d="M9.5 22.5v-7l3.5 4 3.5-4v7" />
          <path d="M21 15.5v6.5" />
          <path d="M19 20l2 2 2-2" />
        </g>
      ) : kind === "html" ? (
        <g
          className="text-white"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.94"
        >
          <path d="M12 16l-3 3 3 3" />
          <path d="M20 16l3 3-3 3" />
          <path d="M17.2 15.2l-2.4 7.6" />
        </g>
      ) : (
        <g className="text-white" fill="currentColor" opacity="0.92">
          <rect x="14.2" y="12.5" width="2" height="2" rx="0.5" />
          <rect x="16.2" y="14.5" width="2" height="2" rx="0.5" />
          <rect x="14.2" y="16.5" width="2" height="2" rx="0.5" />
          <rect x="16.2" y="18.5" width="2" height="2" rx="0.5" />
          <rect x="13.8" y="21" width="4.4" height="3.2" rx="1" />
        </g>
      )}
    </svg>
  );
}

function formatArtifactMeta(
  doc: GeneratedDocument,
  containerKind: "chat" | "code",
  createdLabel: string,
): string {
  const parts: string[] = [];
  if (containerKind === "code" && doc.relativePath && doc.relativePath !== doc.fileName) {
    parts.push(doc.relativePath);
  }
  if (doc.sizeBytes > 0) {
    parts.push(formatAttachmentSize(doc.sizeBytes));
  }
  parts.push(createdLabel);
  return parts.join(" · ");
}

function ArtifactRow({
  document,
  containerKind,
  canOpenNative,
  canOpenFolder,
  revealLabel,
  onOpenNative,
  onDownload,
  onOpenFolder,
  onRequestDelete,
}: {
  readonly document: GeneratedDocument;
  readonly containerKind: "chat" | "code";
  readonly canOpenNative: boolean;
  readonly canOpenFolder: boolean;
  readonly revealLabel: string | undefined;
  readonly onOpenNative: (document: GeneratedDocument) => void;
  readonly onDownload: (document: GeneratedDocument) => void;
  readonly onOpenFolder: (document: GeneratedDocument) => void;
  readonly onRequestDelete: (document: GeneratedDocument) => void;
}) {
  const gt = useGT();
  const createdLabel = formatArtifactCreatedTime(document.createdAt);

  return (
    <div
      className="cursor-pointer rounded-lg transition-colors"
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("button, [role='menu'], [role='menuitem']") !== null
        ) {
          return;
        }
        if (canOpenNative) onOpenNative(document);
      }}
    >
      <ListRow
        icon={<ArtifactFileIcon format={document.format} />}
        title={
          <button
            type="button"
            className="block max-w-full cursor-pointer truncate text-left focus-visible:underline focus-visible:outline-none"
            onClick={() => {
              if (canOpenNative) onOpenNative(document);
            }}
          >
            {document.fileName}
          </button>
        }
        menu={{
          label: gt("Actions for {name}", { name: document.fileName }),
          items: (
            <>
              <MenuItem
                disabled={!canOpenNative}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenNative(document);
                }}
              >
                <ExternalLinkIcon className="size-3.5" />
                <span>
                  <T>Open</T>
                </span>
              </MenuItem>
              <MenuItem
                disabled={!canOpenFolder}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenFolder(document);
                }}
              >
                <FolderOpenIcon className="size-3.5" />
                <span>{revealLabel ?? <T>Open folder</T>}</span>
              </MenuItem>
              <MenuItem
                onClick={(event) => {
                  event.stopPropagation();
                  onDownload(document);
                }}
              >
                <DownloadIcon className="size-3.5" />
                <span>
                  <T>Download</T>
                </span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={(event) => {
                  event.stopPropagation();
                  onRequestDelete(document);
                }}
              >
                <Trash2Icon className="size-3.5" />
                <span>
                  <T>Remove</T>
                </span>
              </MenuItem>
            </>
          ),
        }}
        meta={formatArtifactMeta(document, containerKind, createdLabel)}
      />
    </div>
  );
}

function ArtifactsPageBody({
  environmentId,
  category,
  searchQuery,
  onSelectCategory,
  onClearFilters,
  resolveWorkspaceRoot,
}: {
  readonly environmentId: EnvironmentId;
  readonly category: ArtifactCategory;
  readonly searchQuery: string;
  readonly onSelectCategory: (category: ArtifactCategory) => void;
  readonly onClearFilters: () => void;
  readonly resolveWorkspaceRoot: (
    projectId: ProjectId,
    document: GeneratedDocument,
  ) => string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const query = useEnvironmentQuery(chatDocumentsList({ environmentId, input: {} }));
  const deleteCmd = useAtomCommand(deleteChatDocument, { label: "delete artifact" });
  const fileActions = useDocumentFileActions(environmentId);

  const [pendingDelete, setPendingDelete] = useState<GeneratedDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedProjects, setExpandedProjects] = useState<ReadonlySet<ProjectId>>(() => new Set());

  // Refresh on mount and window focus so artifacts generated in Chat or Code appear immediately.
  const refreshArtifacts = query.refresh;
  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- Subscribes to window focus to re-fetch external artifact changes.
  useEffect(() => {
    refreshArtifacts();
    const handleFocus = () => refreshArtifacts();
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refreshArtifacts]);

  const documents = query.data?.documents ?? [];
  const containers = query.data?.containers ?? [];

  const groups = groupArtifactsByContainer({
    documents,
    containers,
    category,
    searchQuery,
  });

  const isSearching = searchQuery.trim().length > 0;

  const toggleExpandProject = (projectId: ProjectId) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleCreateWithAgent = () => {
    void navigate({ to: "/new" });
  };

  const handleConfirmDelete = async () => {
    if (pendingDelete === null) return;
    setDeleting(true);
    setActionError(null);
    const target = pendingDelete;
    const result = unwrapCommandResult(
      await deleteCmd({
        environmentId,
        input: { documentId: target.documentId },
      }),
    );
    setDeleting(false);
    if (!result.ok) {
      setActionError(result.message);
      return;
    }
    setPendingDelete(null);
  };

  const errorBanner = actionError ?? query.error;

  return (
    <div className="flex flex-col gap-6">
      {errorBanner ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs">
          {errorBanner}
        </div>
      ) : null}

      {query.isPending && documents.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          <Spinner className="mr-2 size-4" />
          <span>
            <T>Loading artifacts...</T>
          </span>
        </div>
      ) : documents.length === 0 ? (
        <EmptyCard
          message={
            <div className="flex flex-col gap-1">
              <p className="font-medium text-foreground">
                <T>No artifacts saved yet.</T>
              </p>
              <p>
                <T>
                  Ask an agent to create a Word doc, PDF, slide deck, spreadsheet, or Chat markdown
                  file and it will appear here automatically.
                </T>
              </p>
            </div>
          }
          actions={
            <Button size="sm" onClick={handleCreateWithAgent}>
              <BotIcon className="size-3.5" />
              <span>
                <T>Create with Agent</T>
              </span>
            </Button>
          }
        />
      ) : groups.length === 0 ? (
        <EmptyCard
          message={<T>No artifacts match your filter.</T>}
          actions={
            <Button size="sm" variant="outline" onClick={onClearFilters}>
              <T>Clear filters</T>
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map((group) => {
            const expanded = isSearching || expandedProjects.has(group.projectId);
            const visibleDocuments = expanded
              ? group.documents
              : group.documents.slice(0, DEFAULT_VISIBLE_PER_SECTION);
            const remainingCount = group.documents.length - visibleDocuments.length;
            const subtitle =
              group.kind === "chat"
                ? gt("Chat notebook · {count} files", { count: group.documents.length })
                : gt("Code project · {count} files", { count: group.documents.length });

            return (
              <section key={group.projectId} className="flex flex-col gap-3">
                <SectionHeading title={group.title} subtitle={subtitle} />
                <div className="grid grid-cols-1 gap-x-10 gap-y-2 md:grid-cols-2">
                  {visibleDocuments.map((doc) => (
                    <ArtifactRow
                      key={doc.documentId}
                      document={doc}
                      containerKind={group.kind}
                      canOpenNative={fileActions.canOpenNative}
                      canOpenFolder={fileActions.canOpenFolder}
                      revealLabel={fileActions.revealLabel}
                      onDownload={(target) => void fileActions.download(target)}
                      onOpenNative={(target) =>
                        fileActions.openNative(
                          target,
                          resolveWorkspaceRoot(target.projectId, target),
                        )
                      }
                      onOpenFolder={(target) =>
                        fileActions.openFolder(
                          target,
                          resolveWorkspaceRoot(target.projectId, target),
                        )
                      }
                      onRequestDelete={setPendingDelete}
                    />
                  ))}
                </div>
                {!isSearching && group.documents.length > DEFAULT_VISIBLE_PER_SECTION ? (
                  <div>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => toggleExpandProject(group.projectId)}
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
          })}
        </div>
      )}

      {!isSearching ? (
        <HeroCard
          artActions={[
            {
              label: gt("Filter to documents"),
              icon: <ArtifactFileIcon format="docx" className="size-8" />,
              onClick: () => onSelectCategory("documents"),
            },
            {
              label: gt("Filter to slides"),
              icon: <ArtifactFileIcon format="pptx" className="size-8" />,
              onClick: () => onSelectCategory("slides"),
            },
            {
              label: gt("Filter to PDFs"),
              icon: <ArtifactFileIcon format="pdf" className="size-8" />,
              onClick: () => onSelectCategory("pdfs"),
            },
          ]}
          eyebrow={<T>Artifact Library</T>}
          title={<T>All Your AI-Created Documents</T>}
          body={
            <T>
              Word docs, PDFs, slide decks, spreadsheets, and pages created by agents across Chat
              and Code modes are saved here automatically, along with Markdown notes from Chat.
            </T>
          }
          actions={
            <>
              <Button size="sm" onClick={handleCreateWithAgent}>
                <BotIcon className="size-3.5" />
                <span>
                  <T>Create with Agent</T>
                </span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={query.isPending}
                onClick={() => query.refresh()}
              >
                <RefreshCwIcon className={cn("size-3.5", query.isPending && "animate-spin")} />
                <span>
                  <T>Refresh</T>
                </span>
              </Button>
            </>
          }
        />
      ) : null}

      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              <T>Remove from Artifacts?</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                This removes the file from your Artifacts list. The file on your computer stays in
                its folder.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button disabled={deleting} variant="outline" onClick={() => setPendingDelete(null)}>
              <T>Cancel</T>
            </Button>
            <Button
              disabled={deleting}
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? <T>Removing...</T> : <T>Remove</T>}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

export function ArtifactsPage() {
  const search = useSearch({ from: "/_chat/artifacts" });
  const navigate = useNavigate();
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const category: ArtifactCategory = search.tab ?? "all";
  const [searchQuery, setSearchQuery] = useState("");

  const setCategory = (tab: ArtifactCategory) => {
    void navigate({
      to: "/artifacts",
      search: tab === "all" ? {} : { tab },
      replace: true,
    });
  };

  const projectsById = new Map<ProjectId, string>();
  if (primaryEnvironmentId !== null) {
    for (const project of projects) {
      if (project.environmentId === primaryEnvironmentId) {
        projectsById.set(project.id, project.workspaceRoot);
      }
    }
  }

  const resolveWorkspaceRoot = (projectId: ProjectId, doc: GeneratedDocument): string | null =>
    projectsById.get(projectId) ?? fallbackWorkspaceRootFromAbsolutePath(doc.absolutePath);

  return (
    <PageShell title={<T>Artifacts</T>}>
      <div className="flex flex-col gap-3">
        <PageHeading
          title={<T>Artifacts</T>}
          right={
            <PillTabs
              label={gt("Filter artifacts by format")}
              options={[
                { value: "all", label: <T>All</T> },
                { value: "documents", label: <T>Documents</T> },
                { value: "slides", label: <T>Slides</T> },
                { value: "pdfs", label: <T>PDFs</T> },
                { value: "sheets", label: <T>Sheets</T> },
                { value: "pages", label: <T>Pages</T> },
              ]}
              value={category}
              onChange={setCategory}
            />
          }
        />

        <SearchField
          placeholder={gt("Search artifacts by name, project, or format...")}
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>

      {!primaryEnvironmentId ? (
        <div className="py-12 text-center text-muted-foreground text-sm">
          <T>Connect to a Von environment to view artifacts.</T>
        </div>
      ) : (
        <ArtifactsPageBody
          environmentId={primaryEnvironmentId}
          category={category}
          searchQuery={searchQuery}
          onSelectCategory={setCategory}
          onClearFilters={() => {
            setCategory("all");
            setSearchQuery("");
          }}
          resolveWorkspaceRoot={resolveWorkspaceRoot}
        />
      )}
    </PageShell>
  );
}
