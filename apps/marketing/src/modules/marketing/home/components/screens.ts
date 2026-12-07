// Regenerate with `apps/marketing/scripts/capture-screens.ts` (same file names and size).

export const SCREEN_SIZE = { width: 1280, height: 800 } as const;

export const SCREENS = {
	dashboardLight: "/screens/dashboard-light.png",
	dashboardDark: "/screens/dashboard-dark.png",
	assistant: "/screens/chat.png",
	team: "/screens/team.png",
} as const;

export type ScreenId = keyof typeof SCREENS;
