import { useGT } from "gt-react";
import {
  CpuIcon,
  GlobeIcon,
  ListTodoIcon,
  MessageSquareIcon,
  Minimize2Icon,
  PlugIcon,
  RotateCcwIcon,
  TerminalIcon,
  TimerIcon,
} from "lucide-react";

import { ContextChipPopover } from "../../composer/contextChipParts";

export function SlashCommandIcon(props: { name: string; className?: string }) {
  switch (props.name.replace(/^\//, "").toLowerCase()) {
    case "goal":
      return <TimerIcon aria-hidden="true" className={props.className} />;
    case "model":
      return <CpuIcon aria-hidden="true" className={props.className} />;
    case "clear":
      return <RotateCcwIcon aria-hidden="true" className={props.className} />;
    case "side":
    case "btw":
      return <MessageSquareIcon aria-hidden="true" className={props.className} />;
    case "compact":
      return <Minimize2Icon aria-hidden="true" className={props.className} />;
    case "plan":
      return <ListTodoIcon aria-hidden="true" className={props.className} />;
    case "research":
      return <GlobeIcon aria-hidden="true" className={props.className} />;
    default:
      return <TerminalIcon aria-hidden="true" className={props.className} />;
  }
}

export function ConnectorIcon(props: { logoUrl: string | null | undefined; className?: string }) {
  if (props.logoUrl) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={props.className ?? "size-[1em] shrink-0 object-contain"}
        src={props.logoUrl}
      />
    );
  }
  return <PlugIcon aria-hidden="true" className={props.className} />;
}

export function SlashCommandChipPopover(props: {
  name: string;
  description: string | null;
  source: string;
}) {
  const gt = useGT();
  return (
    <ContextChipPopover
      kind="neutral"
      icon={<SlashCommandIcon name={props.name} />}
      label={props.name}
      accessibleLabel={gt("Command {name}", { name: `/${props.name}` })}
      copyMarkdown={props.source}
    >
      <div className="space-y-1.5 p-2 text-sm">
        <p className="font-medium">/{props.name}</p>
        <p className="text-secondary-label">{props.description || gt("Slash command")}</p>
      </div>
    </ContextChipPopover>
  );
}

export function ConnectorChipPopover(props: {
  name: string;
  logoUrl: string | null;
  description: string | null;
  source: string;
}) {
  const gt = useGT();
  return (
    <ContextChipPopover
      kind="neutral"
      icon={<ConnectorIcon logoUrl={props.logoUrl} />}
      label={props.name}
      accessibleLabel={gt("Connector {name}", { name: props.name })}
      copyMarkdown={props.source}
    >
      <div className="space-y-1.5 p-2 text-sm">
        <p className="font-medium">{props.name}</p>
        <p className="text-secondary-label">
          {props.description || gt("Connected {name} plugin", { name: props.name })}
        </p>
      </div>
    </ContextChipPopover>
  );
}
