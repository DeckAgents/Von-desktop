import type { EnvironmentId, SkillScanPreviewResult } from "@von/contracts";
import { AlertTriangleIcon, ShieldCheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";

import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { skillsScanPreview } from "./safetyState";

export interface PendingSkillInstallInfo {
  readonly name: string;
  readonly description: string;
  readonly author?: string;
  readonly sourceUrl?: string;
  readonly version?: string;
  readonly updatedAt?: string;
}

export function SkillPermissionDialog({
  environmentId,
  skill,
  installing,
  onConfirmInstall,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly skill: PendingSkillInstallInfo | null;
  readonly installing: boolean;
  readonly onConfirmInstall: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const scanCmd = useAtomCommand(skillsScanPreview, "Scan skill");
  const [scanState, setScanState] = useState<{
    readonly skillName: string;
    readonly result: SkillScanPreviewResult;
  } | null>(null);

  const scanResult = skill && scanState?.skillName === skill.name ? scanState.result : null;
  const scanning = skill !== null && scanResult === null;

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- runs static skill scan RPC when the permission dialog opens
  useEffect(() => {
    if (!skill) return;
    let cancelled = false;
    void scanCmd({
      environmentId,
      input: {
        name: skill.name,
        description: skill.description,
        ...(skill.sourceUrl ? { sourceUrl: skill.sourceUrl } : {}),
        ...(skill.author ? { author: skill.author } : {}),
        ...(skill.version ? { version: skill.version } : {}),
        ...(skill.updatedAt ? { updatedAt: skill.updatedAt } : {}),
      },
    }).then((res) => {
      if (!cancelled && res._tag === "Success") {
        setScanState({ skillName: skill.name, result: res.value });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [skill, environmentId, scanCmd]);

  return (
    <Dialog open={skill !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{skill ? skill.name : ""}</DialogTitle>
          <DialogDescription>
            <T>Review permissions and static scan results before installing.</T>
          </DialogDescription>
        </DialogHeader>

        {skill ? (
          <div className="space-y-3 py-2 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-md border border-border/60 bg-muted/20 p-2.5">
              <div>
                <span className="text-muted-foreground">
                  <T>Author:</T>{" "}
                </span>
                <span className="font-medium text-foreground">{skill.author || gt("Unknown")}</span>
              </div>
              <div>
                <span className="text-muted-foreground">
                  <T>Version:</T>{" "}
                </span>
                <span className="font-medium text-foreground">{skill.version || gt("Latest")}</span>
              </div>
              <div className="col-span-2 truncate">
                <span className="text-muted-foreground">
                  <T>Source:</T>{" "}
                </span>
                <span className="font-medium text-foreground">
                  {skill.sourceUrl || gt("Local registry")}
                </span>
              </div>
              {skill.updatedAt ? (
                <div className="col-span-2">
                  <span className="text-muted-foreground">
                    <T>Last updated:</T>{" "}
                  </span>
                  <span className="text-foreground">{skill.updatedAt}</span>
                </div>
              ) : null}
            </div>

            {scanning ? (
              <p className="text-muted-foreground">
                <T>Running static scan…</T>
              </p>
            ) : scanResult ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  {scanResult.verified ? (
                    <Badge variant="secondary">
                      <ShieldCheckIcon className="mr-1 size-3" aria-hidden="true" />
                      <T>Verified</T>
                    </Badge>
                  ) : (
                    <Badge variant="outline">
                      <AlertTriangleIcon className="mr-1 size-3 text-warning" aria-hidden="true" />
                      <T>Unverified</T>
                    </Badge>
                  )}
                  <span className="text-muted-foreground">
                    {scanResult.verified
                      ? gt("Provenance and static scan passed (not a security guarantee).")
                      : gt("Static scan flagged items or provenance is missing.")}
                  </span>
                </div>

                {scanResult.findings.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-4 text-foreground">
                    {scanResult.findings.map((finding) => (
                      <li key={finding}>{finding}</li>
                    ))}
                  </ul>
                ) : null}

                <div className="space-y-1 rounded-md border border-border/60 p-2.5">
                  <p>
                    <span className="font-medium text-foreground">
                      <T>Can read:</T>{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {scanResult.reads.join(", ") || gt("None")}
                    </span>
                  </p>
                  <p>
                    <span className="font-medium text-foreground">
                      <T>Can write:</T>{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {scanResult.writes.join(", ") || gt("None")}
                    </span>
                  </p>
                  <p>
                    <span className="font-medium text-foreground">
                      <T>Can run:</T>{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {scanResult.runs.join(", ") || gt("None")}
                    </span>
                  </p>
                  <p>
                    <span className="font-medium text-foreground">
                      <T>Network:</T>{" "}
                    </span>
                    <span className="text-muted-foreground">
                      {scanResult.domains.length > 0
                        ? scanResult.domains.join(", ")
                        : gt("No external domains detected")}
                    </span>
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={installing} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button variant="default" disabled={installing || scanning} onClick={onConfirmInstall}>
            <T>Install</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
