import type { SVGProps } from "react";

type OcIconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 15, viewBox = "0 0 16 16", children, ...props }: OcIconProps) {
  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={size}
      fill="none"
      strokeWidth={1.35}
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Exact OpenCode icons from D:\opencode\packages\ui\src\icons\catalog.ts */
export function OcBrainIcon(props: OcIconProps) {
  return (
    <Svg viewBox="0 0 14 14" strokeWidth={1.1} {...props}>
      <path
        d="M6.99997 3.5C6.99997 2.53322 7.7832 1.75 8.74997 1.75C9.71675 1.75 10.5 2.53322 10.5 3.5C10.5 3.57233 10.4875 3.64156 10.479 3.71156C11.4706 3.80022 12.25 4.62389 12.25 5.63889C12.25 6.43222 11.7732 7.11278 11.0919 7.41456C11.55 7.68522 11.8611 8.17911 11.8611 8.75C11.8611 9.54956 11.2552 10.2006 10.479 10.2884C10.4875 10.3584 10.5 10.4277 10.5 10.5C10.5 11.4668 9.71675 12.25 8.74997 12.25C7.7832 12.25 6.99997 11.4668 6.99997 10.5M6.99997 3.5C6.99997 2.53322 6.21675 1.75 5.24997 1.75C4.2832 1.75 3.49997 2.53322 3.49997 3.5C3.49997 3.57233 3.51241 3.64156 3.52097 3.71156C2.5293 3.80022 1.74997 4.62389 1.74997 5.63889C1.74997 6.43222 2.22675 7.11278 2.90808 7.41456C2.44997 7.68522 2.13886 8.17911 2.13886 8.75C2.13886 9.54956 2.74474 10.2006 3.52097 10.2884C3.51241 10.3584 3.49997 10.4277 3.49997 10.5C3.49997 11.4668 4.2832 12.25 5.24997 12.25C6.21675 12.25 6.99997 11.4668 6.99997 10.5M6.99997 3.5V10.5M4.27773 7.58334H3.6944C3.41362 7.58334 3.14607 7.52345 2.90496 7.4169M11.095 7.4169C10.8539 7.52345 10.5863 7.58334 10.3055 7.58334H9.7222"
        stroke="currentColor"
        strokeLinecap="square"
      />
    </Svg>
  );
}

export function OcTerminalIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M4.5 11.5L7.5 8.5L4.5 5.5M11.5 11.5H8.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M1.5 14.25V1.75C1.5 1.61193 1.61193 1.5 1.75 1.5H14.25C14.3881 1.5 14.5 1.61193 14.5 1.75V14.25C14.5 14.3881 14.3881 14.5 14.25 14.5H1.75C1.61193 14.5 1.5 14.3881 1.5 14.25Z"
        strokeLinecap="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcSearchIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M11.5 7C11.5 9.48528 9.48528 11.5 7 11.5C4.51472 11.5 2.5 9.48528 2.5 7C2.5 4.51472 4.51472 2.5 7 2.5C9.48528 2.5 11.5 4.51472 11.5 7Z"
        stroke="currentColor"
      />
      <path d="M13.5 13.5L10.5 10.5" strokeLinecap="round" stroke="currentColor" />
    </Svg>
  );
}

export function OcEditIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M8.5 2.5H2.5V13.5H13.5V7.5M7.5 8.5V6.5L12.5 1.5L14.5 3.5L9.5 8.5H7.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcEyeIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M1.5 8C2.5 6.5 4.5 4 8 4C11.5 4 13.5 6.5 14.5 8C13.5 9.5 11.5 12 8 12C4.5 12 2.5 9.5 1.5 8Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M9.5 8C9.5 8.82843 8.82843 9.5 8 9.5C7.17157 9.5 6.5 8.82843 6.5 8C6.5 7.17157 7.17157 6.5 8 6.5C8.82843 6.5 9.5 7.17157 9.5 8Z"
        fill="currentColor"
        stroke="none"
      />
    </Svg>
  );
}

export function OcGlobeIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M14.5 8C14.5 11.5899 11.5899 14.5 8 14.5C4.41015 14.5 1.5 11.5899 1.5 8C1.5 4.41015 4.41015 1.5 8 1.5C11.5899 1.5 14.5 4.41015 14.5 8Z"
        stroke="currentColor"
      />
      <path d="M1.5 8H14.5" strokeLinecap="round" strokeLinejoin="round" stroke="currentColor" />
      <path
        d="M8 1.5C6.5 3 5.5 5.5 5.5 8C5.5 10.5 6.5 13 8 14.5C9.5 13 10.5 10.5 10.5 8C10.5 5.5 9.5 3 8 1.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcCodeIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M4.5 4.5L1.5 8L4.5 11.5M11.5 4.5L14.5 8L11.5 11.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path d="M6.5 13.5L9.5 2.5" strokeLinecap="round" stroke="currentColor" />
    </Svg>
  );
}

export function OcBoltIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M9 1.5L3.5 9H7.5L7 14.5L12.5 7H8.5L9 1.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcCommentIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M1.5 2.5V10.5H5.5L8 13.5L10.5 10.5H14.5V2.5H1.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcChecklistIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M8.5 4.5H14.5M8.5 11.5H14.5M1.5 2.5V6.5H5.5V2.5H1.5ZM1.5 9.5V13.5H5.5V9.5H1.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcCheckIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M4.5 7.5L7 11.5L11.5 4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcFolderIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M1.5 13.5V2.5H5.5L8.5 5.5H14.5V13.5H1.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcFileIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M3.5 13.25V2.75C3.5 2.61193 3.61193 2.5 3.75 2.5H8.39645C8.46275 2.5 8.52634 2.52634 8.57322 2.57322L12.4268 6.42678C12.4737 6.47366 12.5 6.53725 12.5 6.60355V13.25C12.5 13.3881 12.3881 13.5 12.25 13.5H3.75C3.61193 13.5 3.5 13.3881 3.5 13.25Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}

export function OcCopyIcon(props: OcIconProps) {
  return (
    <Svg {...props}>
      <path
        d="M9.5 3.5V1.5H1.5V10.5H4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
      <path
        d="M6.5 14.5V5.5H14.5V14.5H6.5Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="currentColor"
      />
    </Svg>
  );
}
