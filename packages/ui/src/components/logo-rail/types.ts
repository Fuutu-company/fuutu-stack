export type LogoItem = {
	id: string;
	name: string;
	description: string;
	detail?: string;
	logo: string;
	logoAlt: string;
	/** For monochrome-black logos. */
	invertInDark?: boolean;
};

export type LogoRailProps = {
	items: LogoItem[];
	className?: string;
};
