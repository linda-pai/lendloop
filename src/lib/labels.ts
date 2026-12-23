import type { Doc } from "../../convex/_generated/dataModel";

export type ToolCategory = Doc<"tools">["category"];
export type ToolCondition = Doc<"tools">["condition"];

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  ladders: "Ladders",
  cleaning: "Cleaning",
  other: "Other",
};

export const CONDITION_LABELS: Record<ToolCondition, string> = {
  new: "New",
  good: "Good",
  fair: "Fair",
  worn: "Worn",
};

export const CATEGORIES = Object.keys(CATEGORY_LABELS) as ToolCategory[];
export const CONDITIONS = Object.keys(CONDITION_LABELS) as ToolCondition[];
