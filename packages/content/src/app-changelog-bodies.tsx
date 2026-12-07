import type { ComponentType } from "react";
import ChangelogExample from "./changelog/example";
import ChangelogExampleDe from "./changelog/example.de";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Bodies per slug and
 * locale for every `./app-changelog.ts` entry (a missing slug throws).
 */
export const appChangelogBodies: Record<
	string,
	Record<string, ComponentType>
> = {
	example: { en: ChangelogExample, de: ChangelogExampleDe },
};
