import {
  BookOpen,
  ClipboardCheck,
  Crosshair,
  Flame,
  Layers,
  MessageCircleQuestion,
  ScrollText,
  Sparkles,
  Star,
  Target,
} from "lucide-react";
import type { AchievementIcon as IconName } from "@/lib/gamification/achievements";

/** Achievement definitions name an icon; this is the one place that draws it. */
const ICONS: Record<IconName, typeof Star> = {
  sparkles: Sparkles,
  layers: Layers,
  target: Target,
  message: MessageCircleQuestion,
  book: BookOpen,
  scroll: ScrollText,
  clipboard: ClipboardCheck,
  crosshair: Crosshair,
  flame: Flame,
  star: Star,
};

export function AchievementIcon({ name, className }: { name: IconName; className?: string }) {
  const Icon = ICONS[name];
  return <Icon className={className} aria-hidden />;
}
