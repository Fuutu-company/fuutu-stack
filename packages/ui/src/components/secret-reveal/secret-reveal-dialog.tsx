"use client";

import type { ReactNode } from "react";
import { Button } from "../button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../dialog";
import { SecretField, type SecretFieldLabels } from "./secret-field";

export type SecretRevealDialogLabels = SecretFieldLabels & {
	done: string;
	close: string;
};

/** Shows a secret exactly once; an outside click does not dismiss it. */
export function SecretRevealDialog({
	open,
	secret,
	onClose,
	title,
	description,
	labels,
	children,
}: {
	open: boolean;
	secret: string | null;
	onClose: () => void;
	title: string;
	description: string;
	labels: SecretRevealDialogLabels;
	children?: ReactNode;
}) {
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
		>
			<DialogContent
				className="sm:max-w-md"
				closeLabel={labels.close}
				onInteractOutside={(event) => event.preventDefault()}
			>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				{secret !== null && <SecretField secret={secret} labels={labels} />}
				{children}
				<DialogFooter>
					<Button type="button" onClick={onClose}>
						{labels.done}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
