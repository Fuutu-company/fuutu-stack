import { Controls } from "./controls";
import { Display } from "./display";
import { Fields } from "./fields";
import { Overlays } from "./overlays";
import { SidebarSection } from "./sidebar-section";

export function ComponentMatrix() {
	return (
		<div className="space-y-14">
			<Controls />
			<Fields />
			<Overlays />
			<Display />
			<SidebarSection />
		</div>
	);
}
