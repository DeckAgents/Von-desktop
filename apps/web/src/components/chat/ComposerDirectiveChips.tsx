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

import { ContextChipPopover } from "../contextChipParts";

export function ComputerUseIcon(props: { className?: string | undefined }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={props.className}
    >
      <rect x="2.5" y="3.5" width="19" height="13.5" rx="2.5" />
      <path d="M9 20.5h6M12 17v3.5" />
      <path d="M9.5 7.5l6.5 2.5-2.6.95-.95 2.6L9.5 7.5z" fill="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function BrowserUseIcon(props: { className?: string | undefined }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={props.className}
    >
      <rect x="2.5" y="3.5" width="19" height="17" rx="2.5" />
      <path d="M2.5 8.5h19" />
      <circle cx="5.5" cy="6" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="8" cy="6" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="6" r="0.75" fill="currentColor" stroke="none" />
      <path d="M9.5 11.5l6.5 2.5-2.6.95-.95 2.6L9.5 11.5z" fill="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function SlashCommandIcon(props: { name: string; className?: string }) {
  switch (props.name.replace(/^\//, "").toLowerCase()) {
    case "computer-use":
      return <ComputerUseIcon className={props.className} />;
    case "browser-use":
      return <BrowserUseIcon className={props.className} />;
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
