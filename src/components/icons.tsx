// One small line-icon set (16px grid, 1.5 stroke) so the app needs no icon package.
const PATHS = {
  overview: "M2.5 2.5h4.5v6h-4.5zM9 2.5h4.5v3.5h-4.5zM9 8h4.5v5.5h-4.5zM2.5 10.5h4.5v3h-4.5z",
  order: "M4 1.75h5.5L12.5 4.75v9.5h-8.5zM9.25 1.75v3.25h3.25M6 8h4.5M6 10.75h4.5",
  brandpo: "M13.75 2.25 7.25 8.75M13.75 2.25 9.5 13.75 7.25 8.75 2.25 6.5z",
  shipment: "M8 1.75l5.75 3v6.5L8 14.25l-5.75-3v-6.5zM2.25 4.75 8 7.75l5.75-3M8 7.75v6.5",
  triage: "M2.25 9.5h3l1 2h3.5l1-2h3M2.25 9.5v4.25h11.5V9.5M4 6.75V2.25h8v4.5M6.5 4.5h3",
  backorder: "M8 2.25a5.75 5.75 0 1 1 0 11.5 5.75 5.75 0 0 1 0-11.5M8 5v3.25l2.25 1.25",
  cap: "M2.25 12.5a6.25 6.25 0 1 1 11.5 0M8 10l2.75-3.75M8 9.9v.1",
  invoice: "M3.5 1.75h9v12.5l-2.25-1.5-2.25 1.5-2.25-1.5-2.25 1.5zM6 5.25h4M6 8h4",
  mail: "M1.75 3.5h12.5v9h-12.5zM2 4l6 4.75L14 4",
  bill: "M2.5 3.5h11v10.25h-11zM2.5 6.75h11M5.5 1.75v3M10.5 1.75v3M5.5 10.25h5",
  payment: "M1.75 3.75h12.5v8.5h-12.5zM1.75 6.75h12.5M4.25 9.75h2.5",
  payout: "M8 2.25v8M5 7.25l3 3 3-3M2.5 10.5v3h11v-3",
  profit: "M2.25 13.75h11.5M4 11V8M8 11V2.75M12 11V5.5",
  customer: "M8 2a2.75 2.75 0 1 1 0 5.5A2.75 2.75 0 0 1 8 2M2.75 13.75c.5-2.75 2.6-4 5.25-4s4.75 1.25 5.25 4",
  user: "M6 3a2.25 2.25 0 1 1 0 4.5A2.25 2.25 0 0 1 6 3M1.75 13c.4-2.4 2.1-3.5 4.25-3.5s3.85 1.1 4.25 3.5M10.5 3.2a2.25 2.25 0 0 1 0 4.1M12 9.9c1.2.5 2 1.6 2.25 3.1",
  store: "M2.75 6.75v7h10.5v-7M1.75 6l1.5-3.75h9.5L14.25 6zM6.5 13.75v-4h3v4",
  manufacturer: "M2.25 13.75V6.25l3.75 2.5v-2.5l3.75 2.5v-6.5h4v11.5zM5 11.25h.1M8 11.25h.1M11 11.25h.1",
  brand:
    "M1.5 6.25h1.25M13.25 6.25h1.25M4.75 5.25a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2M11.25 5.25a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2M7.35 7.5q.65-.6 1.3 0",
  settings:
    "M2 4.75h6.5M12 4.75h2M2 11.25h2M7.5 11.25H14M10.25 3a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5M5.75 9.5a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5",
  upload: "M8 10.25v-8M5 5.25l3-3 3 3M2.5 10.5v3h11v-3",
  download: "M8 2.25v8M5 7.25l3 3 3-3M2.5 10.5v3h11v-3",
  search: "M7 2.25a4.75 4.75 0 1 1 0 9.5 4.75 4.75 0 0 1 0-9.5M10.5 10.5l3.25 3.25",
  signout: "M6.5 2.5h-4v11h4M10 5l3 3-3 3M13 8H6",
  menu: "M2 4.5h12M2 8h12M2 11.5h12",
  close: "M4 4l8 8M12 4l-8 8",
  check: "M3.5 8.5l3 3 6-7",
  alert: "M8 2.25a5.75 5.75 0 1 1 0 11.5 5.75 5.75 0 0 1 0-11.5M8 5v3.5M8 10.9v.1",
  right: "M6 3.5 10.5 8 6 12.5",
  left: "M10 3.5 5.5 8l4.5 4.5",
  trash: "M2.75 4.25h10.5M6 4.25v-2h4v2M4 4.25l.6 9.5h6.8l.6-9.5M6.75 7v4M9.25 7v4",
  plus: "M8 3v10M3 8h10",
  edit: "M10.25 3.25l2.5 2.5-7.5 7.5h-2.5v-2.5zM8.5 5l2.5 2.5",
  up: "M8 13V3M4 7l4-4 4 4",
  down: "M8 3v10M4 9l4 4 4-4",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
