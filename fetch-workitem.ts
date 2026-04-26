/**
 * Azure DevOps Work Item Fetcher
 * Fetches a work item with all related items, descriptions, and comments
 *
 * Usage:
 *   npm run get -- <work-item-id>
 *   npm run get -- <work-item-id> --depth 5
 *   npm run get -- <work-item-id> --json
 *
 * Examples:
 *   npm run get -- 12345
 *   npm run get -- 12345 --depth 5
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
import chalk from "chalk";
import TurndownService from "turndown";
import type { WorkItem, WorkItemComment } from "./src/types.js";
import { workItemService } from "./src/workitems.js";

// HTML to Markdown converter
const turndown = new TurndownService({
	headingStyle: "atx",
	bulletListMarker: "-",
});

// ANSI color helpers
const colors = {
	title: chalk.bold.cyan,
	subtitle: chalk.bold.blue,
	success: chalk.green,
	warning: chalk.yellow,
	error: chalk.red,
	muted: chalk.gray,
	highlight: chalk.bold.white,
	type: {
		Epic: chalk.bold.magenta,
		"Feature Group": chalk.bold.magenta,
		Feature: chalk.bold.yellow,
		"User Story": chalk.bold.green,
		"Product Backlog Item": chalk.bold.green,
		Bug: chalk.bold.red,
		Task: chalk.bold.blue,
		Issue: chalk.bold.cyan,
	},
};

function getTypeColor(type: string) {
	return colors.type[type as keyof typeof colors.type] || chalk.white;
}

function formatDate(dateStr: string): string {
	if (!dateStr) return "unknown";
	try {
		return new Date(dateStr).toLocaleString();
	} catch {
		return dateStr;
	}
}

function wrapText(text: string, maxWidth: number): string[] {
	if (!text) return [];
	const lines = text.split("\n");
	const wrapped: string[] = [];

	for (const line of lines) {
		if (line.length <= maxWidth) {
			wrapped.push(line);
		} else {
			const words = line.split(" ");
			let currentLine = "";

			for (const word of words) {
				if ((currentLine + " " + word).trim().length > maxWidth) {
					if (currentLine) wrapped.push(currentLine);
					currentLine = word;
				} else {
					currentLine = currentLine ? `${currentLine} ${word}` : word;
				}
			}
			if (currentLine) wrapped.push(currentLine);
		}
	}

	return wrapped;
}

// Print single work item with comments
function printWorkItem(
	item: WorkItem,
	label: string | undefined,
	titleColor: ReturnType<typeof chalk.bold>,
	comments: WorkItemComment[],
): void {
	const labelStr = label ? `[${label}] ` : "";
	const typeColor = getTypeColor(item.type);

	console.log(
		`\n${colors.highlight(`${labelStr}#${item.id}`)} ${typeColor(`[${item.type}]`)} ${titleColor(item.title)}`,
	);

	console.log(
		colors.muted(
			`   State: ${item.state} | Assigned: ${item.assignedTo || "Unassigned"} | Iteration: ${item.iterationPath || "N/A"}`,
		),
	);

	if (item.tags && item.tags.length > 0) {
		console.log(colors.muted(`   Tags: ${item.tags.join(", ")}`));
	}

	if (item.description && item.description.trim()) {
		console.log(`\n${colors.subtitle("Description:")}`);
		const md = turndown.turndown(item.description);
		console.log(md);
	}

	// Print relations
	if (item.relations && item.relations.length > 0) {
		console.log(`\n${colors.subtitle("Relations:")}`);
		for (const rel of item.relations) {
			const relType = rel.rel
				.replace("System.LinkTypes.", "")
				.replace("-Forward", "")
				.replace("-Reverse", "");
			const relComment = rel.attributes?.comment
				? ` - "${rel.attributes.comment}"`
				: "";

			console.log(
				`   ${colors.warning(relType)} → ${rel.url.split("/").pop() || rel.url}${relComment}`,
			);
		}
	}

	// Comments
	if (comments && comments.length > 0) {
		console.log(`\n${colors.subtitle(`Comments (${comments.length}):`)}`);
		for (const comment of comments) {
			console.log(
				`  ${chalk.bold.green(comment.createdBy.displayName)} - ${formatDate(comment.createdDate)}`,
			);
			const lines = wrapText(comment.text, 76);
			for (const line of lines) {
				console.log(colors.muted(`     ${line}`));
			}
		}
	}
}

// Print work item tree
function printWorkItemTree(
	root: WorkItem,
	related: Map<number, WorkItem>,
	commentsById: Map<number, WorkItemComment[]>,
): void {
	// Print header
	console.log(
		`\n${chalk.bold.cyan("╔═══════════════════════════════════════════════════════════════════════════════════════════════════════════════╗")}`,
	);
	console.log(
		`${chalk.bold.cyan("║")} ${getTypeColor(root.type)(root.type)} #${root.id}                                                                      ${chalk.bold.cyan("║")}`,
	);
	console.log(
		`${chalk.bold.cyan("╚═══════════════════════════════════════════════════════════════════════════════════════════════════════════════╝")}`,
	);

	// Print root item with its comments
	printWorkItem(
		root,
		"ROOT",
		colors.highlight,
		commentsById.get(root.id) || [],
	);

	// Print related items
	if (related.size > 0) {
		console.log(
			`\n${chalk.bold.blue("───────────────────────────────────────────────────────────────────────────────────────────────────────────────")}`,
		);
		console.log(
			`${chalk.bold.blue("│")}${" Related Work Items".padEnd(84)}${chalk.bold.blue("│")}`,
		);
		console.log(
			`${chalk.bold.blue("───────────────────────────────────────────────────────────────────────────────────────────────────────────────")}`,
		);

		// Group related items by type
		const grouped = new Map<string, WorkItem[]>();
		for (const [, item] of related) {
			const type = item.type;
			if (!grouped.has(type)) grouped.set(type, []);
			grouped.get(type)!.push(item);
		}

		// Print each group
		for (const [type, items] of grouped) {
			console.log(`\n${getTypeColor(type)(`${type}s (${items.length}):`)}`);

			for (const item of items) {
				printWorkItem(
					item,
					undefined,
					getTypeColor(type),
					commentsById.get(item.id) || [],
				);
			}
		}
	}

	console.log();
}

// Main
async function main(): Promise<void> {
	const args = process.argv.slice(2);

	if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
		console.log(`
${chalk.bold.cyan("╔═══════════════════════════════════════════════════════════════════════════════════════╗")}
${chalk.bold.cyan("║")}  Azure DevOps Work Item Fetcher                                                    ${chalk.bold.cyan("║")}
${chalk.bold.cyan("╚═══════════════════════════════════════════════════════════════════════════════════════╝")}

${chalk.bold.blue("USAGE:")}
  npm run get -- <work-item-id> [options]

${chalk.bold.blue("OPTIONS:")}
  --depth <n>  Set recursion depth for related items (default: 5)
  --json       Output as JSON

${chalk.bold.blue("EXAMPLES:")}
  npm run get -- 12345
  npm run get -- 12345 --depth 5
  npm run get -- 12345 --json
`);
		process.exit(0);
	}

	const id = parseInt(args[0], 10);
	if (isNaN(id)) {
		console.log(`${chalk.red("Error:")} Invalid work item ID`);
		console.log("Usage: npm run get -- <work-item-id> [options]");
		console.log("Options:");
		console.log("  --depth <n>  Set recursion depth (default: 5)");
		console.log("  --json       Output as JSON");
		process.exit(1);
	}

	const outputJson = args.includes("--json");
	const depth = args.includes("--depth")
		? parseInt(args[args.indexOf("--depth") + 1], 10) || 5
		: 5;

	try {
		console.log(
			chalk.cyan(
				`Fetching work item #${id} with all related items and comments...`,
			),
		);

		// Use existing workItemService from src/
		const tree = await workItemService.getWorkItem(id, depth);

		// Organize comments by work item ID
		const commentsById = new Map<number, WorkItemComment[]>();
		for (const comment of tree.comments) {
			const existing = commentsById.get(comment.workItemId) || [];
			existing.push(comment);
			commentsById.set(comment.workItemId, existing);
		}

		if (outputJson) {
			const output = {
				root: tree.root,
				related: Object.fromEntries(tree.related),
				comments: Object.fromEntries(commentsById),
			};
			console.log(JSON.stringify(output, null, 2));
		} else {
			printWorkItemTree(tree.root, tree.related, commentsById);
		}
	} catch (error) {
		console.log(
			`${chalk.red("\nError:")} ${error instanceof Error ? error.message : error}`,
		);
		process.exit(1);
	}
}

main();
