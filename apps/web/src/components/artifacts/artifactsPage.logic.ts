import {
  DEFAULT_CHAT_CONTAINER_TITLE,
  type ChatDocumentContainer,
  type DocumentFormat,
  type GeneratedDocument,
  type NotebookKind,
  type ProjectId,
} from "@von/contracts";

export type ArtifactCategory = "all" | "documents" | "sheets" | "slides" | "pdfs" | "pages";

export const ARTIFACT_CATEGORIES: ReadonlyArray<ArtifactCategory> = [
  "all",
  "documents",
  "sheets",
  "slides",
  "pdfs",
  "pages",
];

export function parseArtifactCategory(raw: unknown): ArtifactCategory | undefined {
  return raw === "all" ||
    raw === "documents" ||
    raw === "sheets" ||
    raw === "slides" ||
    raw === "pdfs" ||
    raw === "pages"
    ? raw
    : undefined;
}

export interface ArtifactContainerGroup {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly isDefaultChat: boolean;
  readonly kind: NotebookKind;
  readonly documents: ReadonlyArray<GeneratedDocument>;
}

/** Maps a generated document format to its pill-tab category, or null when only shown under All. */
export function categoryForDocumentFormat(
  format: DocumentFormat,
): Exclude<ArtifactCategory, "all"> | null {
  switch (format) {
    case "docx":
    case "doc":
    case "rtf":
    case "odt":
    case "md":
      return "documents";
    case "xlsx":
    case "xls":
    case "csv":
    case "ods":
      return "sheets";
    case "pptx":
    case "ppt":
    case "odp":
      return "slides";
    case "pdf":
      return "pdfs";
    case "html":
      return "pages";
    case "zip":
      return null;
  }
}

export function documentMatchesCategory(
  format: DocumentFormat,
  category: ArtifactCategory,
): boolean {
  if (category === "all") return true;
  return categoryForDocumentFormat(format) === category;
}

export function documentFormatBadgeLabel(format: DocumentFormat): string {
  return format.toUpperCase();
}

export function resolveArtifactContainerTitle(
  container: Pick<ChatDocumentContainer, "title" | "isDefaultChat"> | undefined,
): string {
  if (container === undefined || container.isDefaultChat) {
    return DEFAULT_CHAT_CONTAINER_TITLE;
  }
  const trimmed = container.title.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_CHAT_CONTAINER_TITLE;
}

function compareNewestFirst(left: GeneratedDocument, right: GeneratedDocument): number {
  const byUpdated = right.updatedAt.localeCompare(left.updatedAt);
  if (byUpdated !== 0) return byUpdated;
  const byCreated = right.createdAt.localeCompare(left.createdAt);
  if (byCreated !== 0) return byCreated;
  return left.fileName.localeCompare(right.fileName);
}

/**
 * Filters documents by category tab and search query, then groups them by container with newest
 * documents first inside each group. Groups are ordered by their most recently updated document
 * so the most active container appears at the top.
 */
export function groupArtifactsByContainer(options: {
  readonly documents: ReadonlyArray<GeneratedDocument>;
  readonly containers: ReadonlyArray<ChatDocumentContainer>;
  readonly category: ArtifactCategory;
  readonly searchQuery: string;
}): ReadonlyArray<ArtifactContainerGroup> {
  const containerById = new Map<ProjectId, ChatDocumentContainer>(
    options.containers.map((container) => [container.projectId, container]),
  );
  const needle = options.searchQuery.trim().toLowerCase();

  const grouped = new Map<
    ProjectId,
    {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly isDefaultChat: boolean;
      readonly kind: NotebookKind;
      readonly documents: GeneratedDocument[];
    }
  >();

  for (const doc of options.documents) {
    if (!documentMatchesCategory(doc.format, options.category)) continue;
    const container = containerById.get(doc.projectId);
    const title = resolveArtifactContainerTitle(container);
    const sourceMode = doc.sourceMode ?? container?.kind ?? "chat";
    if (needle.length > 0) {
      const matchesName = doc.fileName.toLowerCase().includes(needle);
      const matchesContainer = title.toLowerCase().includes(needle);
      const matchesFormat = doc.format.toLowerCase().includes(needle);
      const matchesPath = doc.relativePath.toLowerCase().includes(needle);
      const matchesMode = sourceMode.toLowerCase().includes(needle);
      if (!matchesName && !matchesContainer && !matchesFormat && !matchesPath && !matchesMode) {
        continue;
      }
    }

    let bucket = grouped.get(doc.projectId);
    if (bucket === undefined) {
      bucket = {
        projectId: doc.projectId,
        title,
        isDefaultChat: container?.isDefaultChat ?? false,
        kind: container?.kind ?? sourceMode,
        documents: [],
      };
      grouped.set(doc.projectId, bucket);
    }
    bucket.documents.push(doc);
  }

  const sections: ArtifactContainerGroup[] = [];
  for (const bucket of grouped.values()) {
    bucket.documents.sort(compareNewestFirst);
    sections.push(bucket);
  }

  sections.sort((left, right) => {
    const leftNewest = left.documents[0];
    const rightNewest = right.documents[0];
    if (leftNewest !== undefined && rightNewest !== undefined) {
      const byNewest = compareNewestFirst(leftNewest, rightNewest);
      if (byNewest !== 0) return byNewest;
    }
    if (left.isDefaultChat !== right.isDefaultChat) {
      return left.isDefaultChat ? -1 : 1;
    }
    return left.title.localeCompare(right.title);
  });

  return sections;
}

/** Human-readable created timestamp, e.g. "Jan 12, 2026" (UTC for deterministic rendering). */
export function formatArtifactCreatedTime(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return createdAt;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** Derives the parent folder of a document path when its project is no longer in the active shell. */
export function fallbackWorkspaceRootFromAbsolutePath(absolutePath: string): string | null {
  const normalized = absolutePath.replace(/[\\/]+$/u, "");
  const lastSlash = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (lastSlash <= 0) return null;
  return normalized.slice(0, lastSlash);
}
