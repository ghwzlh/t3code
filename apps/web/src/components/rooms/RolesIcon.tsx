import { createLucideIcon } from "lucide-react";

export const RolesIcon = createLucideIcon("roles", [
  ["circle", { cx: "12", cy: "5", r: "2.75", key: "top" }],
  ["circle", { cx: "5", cy: "17", r: "2.75", key: "left" }],
  ["circle", { cx: "19", cy: "17", r: "2.75", key: "right" }],
  [
    "path",
    { d: "M3.5 14.5A9 9 0 0 1 7 5.5M15 5a9 9 0 0 1 5.5 7.5M16.5 19a9 9 0 0 1-7.5 1", key: "links" },
  ],
]);
