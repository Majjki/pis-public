// The soft tints in packages/ui's tokens.css (--tint-<name> and --tint-<name>-foreground). Apps
// store one of these names for labels, statuses and spaces, and their databases check it, so the
// list lives here, where both the apps' servers and packages/ui can import it at runtime.
export const tintNames = ['clay', 'ochre', 'moss', 'sage', 'lake', 'plum', 'stone'] as const;

export type TintName = (typeof tintNames)[number];
