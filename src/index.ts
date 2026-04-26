#!/usr/bin/env node

/**
 * Azure DevOps CLI - Main entry point
 * Wraps Azure CLI commands for DevOps work item tracking
 */

import chalk from "chalk";
import { auth } from "./auth.js";
import { config } from "./config.js";
import type { WorkItemDiff, WorkItemTree } from "./types.js";
import { workItemService } from "./workitems.js";

// ANSI color helpers
const colors = {
	title: chalk.bold.cyan,
	subtitle: chalk.bold.blue,
	success: chalk.green,
	warning: chalk.yellow,
	error: chalk.red,
	muted: chalk.gray,
	highlight: chalk.bold.white,
};

// CLI Commands
const commands = {
	configure: {
		description: "Configure Azure DevOps connection",
		execute: async () => {
			await auth.configure();
		},
	},

	login: {
		description: "Authenticate via browser (device code flow)",
		execute: async () => {
			await auth.openBrowserAuth();
		},
	},

	logout: {
		description: "Logout from Azure DevOps",
		execute: async () => {
			await auth.logout();
			config.clearCache();
			console.log(colors.success("✓ Logged out and cache cleared"));
		},
	},

	status: {
		description: "Show current configuration status",
		execute: async () => {
			const azureConfig = config.getAzureConfig();
			const cache = config.getCache();

			console.log(
				"\n" + colors.title("╔════════════════════════════════════════╗"),
			);
			console.log(colors.title("║     Azure DevOps CLI Status             ║"));
			console.log(colors.title("╚════════════════════════════════════════╝\n"));

			if (!azureConfig) {
				console.log(colors.warning("⚠ Not configured"));
				console.log("  Run: azdevops configure\n");
				return;
			}

			console.log(colors.subtitle("Connection:"));
			console.log(`  Organization: ${azureConfig.organizationUrl}`);
			console.log(`  Project:      ${azureConfig.project}`);
			console.log(
				`  Authenticated: ${(await auth.checkAuth()) ? colors.success("Yes") : colors.warning("No")}`,
			);

			if (cache) {
				console.log("\n" + colors.subtitle("Cache:"));
				console.log(`  Work Items:   ${cache.workItems.size}`);
				console.log(
					`  Last Updated: ${new Date(cache.lastUpdated).toLocaleString()}`,
				);
			}

			console.log();
		},
	},

	get: {
		description: "Get work item by ID with related items",
		execute: async (args: string[]) => {
			const id = parseInt(args[0], 10);
			if (isNaN(id)) {
				console.log(colors.error("Error: Work item ID required"));
				console.log("Usage: azdevops get <id> [--depth <n>] [--cache]");
				return;
			}

			const depth = args.includes("--depth")
				? parseInt(args[args.indexOf("--depth") + 1], 10)
				: 3;

			const shouldCache = args.includes("--cache");

			const tree = await workItemService.getWorkItem(id, depth);
			printWorkItemTree(tree);

			if (shouldCache) {
				await workItemService.cacheWorkItems(tree);
			}
		},
	},

	related: {
		description: "Get related work items",
		execute: async (args: string[]) => {
			const id = parseInt(args[0], 10);
			if (isNaN(id)) {
				console.log(colors.error("Error: Work item ID required"));
				console.log("Usage: azdevops related <id> [--type <relation-type>]");
				return;
			}

			const relationType = args.includes("--type")
				? args[args.indexOf("--type") + 1]
				: undefined;

			const items = await workItemService.getRelatedWorkItems(id, relationType);

			if (items.length === 0) {
				console.log(colors.muted("No related items found"));
				return;
			}

			console.log(
				"\n" + colors.title(`Related Work Items (${items.length})\n`),
			);
			for (const item of items) {
				console.log(
					colors.subtitle(`#${item.id}`) + ` [${item.type}] ${item.title}`,
				);
				console.log(
					colors.muted(
						`   State: ${item.state} | Assigned: ${item.assignedTo || "Unassigned"}`,
					),
				);
				console.log();
			}
		},
	},

	comments: {
		description: "Get comments for a work item",
		execute: async (args: string[]) => {
			const id = parseInt(args[0], 10);
			if (isNaN(id)) {
				console.log(colors.error("Error: Work item ID required"));
				console.log("Usage: azdevops comments <id>");
				return;
			}

			const tree = await workItemService.getWorkItem(id, 1);
			const comments = tree.comments.filter((c) => c.workItemId === id);

			if (comments.length === 0) {
				console.log(colors.muted("No comments found"));
				return;
			}

			console.log("\n" + colors.title(`Comments (${comments.length})\n`));
			for (const comment of comments) {
				console.log(
					colors.subtitle(
						`${comment.createdBy.displayName} - ${new Date(comment.createdDate).toLocaleString()}`,
					),
				);
				console.log(comment.text);
				console.log(colors.muted("─".repeat(50)));
				console.log();
			}
		},
	},

	attachments: {
		description: "Get attachments for a work item",
		execute: async (args: string[]) => {
			const id = parseInt(args[0], 10);
			if (isNaN(id)) {
				console.log(colors.error("Error: Work item ID required"));
				console.log("Usage: azdevops attachments <id>");
				return;
			}

			const tree = await workItemService.getWorkItem(id, 1);
			const attachments = tree.attachments.filter((a) => a.workItemId === id);

			if (attachments.length === 0) {
				console.log(colors.muted("No attachments found"));
				return;
			}

			console.log("\n" + colors.title(`Attachments (${attachments.length})\n`));
			for (const attachment of attachments) {
				const icon = attachment.isImage ? "🖼️" : "📎";
				console.log(`${icon} ${colors.subtitle(attachment.name)}`);
				console.log(
					colors.muted(
						`   Size: ${formatBytes(attachment.size)} | Type: ${attachment.contentType}`,
					),
				);
				console.log(colors.muted(`   URL: ${attachment.url}`));
				console.log();
			}
		},
	},

	diff: {
		description: "Compare current state with cached state",
		execute: async (args: string[]) => {
			const id = parseInt(args[0], 10);
			if (isNaN(id)) {
				console.log(colors.error("Error: Work item ID required"));
				console.log("Usage: azdevops diff <id>");
				return;
			}

			const diff = await workItemService.getWorkItemDiff(id);
			if (diff) {
				printWorkItemDiff(diff);
			}
		},
	},

	query: {
		description: "Execute WIQL query",
		execute: async (args: string[]) => {
			if (args.length === 0) {
				console.log(colors.error("Error: WIQL query required"));
				console.log('Usage: azdevops query "<wiql>"');
				console.log("\nExample:");
				console.log(
					"  azdevops query \"SELECT [System.Id], [System.Title] FROM WorkItems WHERE [System.State] = 'Active'\"",
				);
				return;
			}

			const wiql = args.join(" ");
			const items = await workItemService.queryWorkItems(wiql);

			if (items.length === 0) {
				console.log(colors.muted("Query returned no results"));
				return;
			}

			console.log("\n" + colors.title(`Query Results (${items.length})\n`));
			for (const item of items) {
				console.log(
					colors.subtitle(`#${item.id}`) + ` [${item.type}] ${item.title}`,
				);
				console.log(
					colors.muted(
						`   State: ${item.state} | Assigned: ${item.assignedTo || "Unassigned"}`,
					),
				);
				console.log();
			}
		},
	},

	cache: {
		description: "Manage cached data",
		execute: async (args: string[]) => {
			const subcommand = args[0];

			if (subcommand === "clear") {
				config.clearCache();
				console.log(colors.success("✓ Cache cleared"));
			} else if (subcommand === "show") {
				const cache = config.getCache();
				if (!cache) {
					console.log(colors.muted("No cached data"));
					return;
				}

				console.log("\n" + colors.title("Cached Data\n"));
				console.log(`Work Items: ${cache.workItems.size}`);
				console.log(
					`Last Updated: ${new Date(cache.lastUpdated).toLocaleString()}`,
				);

				console.log("\n" + colors.subtitle("Work Item IDs:"));
				for (const [id, item] of cache.workItems) {
					console.log(`  #${id} [${item.type}] ${item.title}`);
				}
			} else {
				console.log(colors.error("Unknown subcommand"));
				console.log("Usage: azdevops cache [clear|show]");
			}
		},
	},

	help: {
		description: "Show help",
		execute: async () => {
			printHelp();
		},
	},
};

// Print functions
function printHelp(): void {
	console.log(`
${colors.title("╔═══════════════════════════════════════════════════════════════════╗")}
${colors.title("║                    Azure DevOps CLI v1.0.0                          ║")}
${colors.title("╚═══════════════════════════════════════════════════════════════════╝")}

${colors.subtitle("USAGE:")}
  azdevops <command> [options]

${colors.subtitle("COMMANDS:")}
${Object.entries(commands)
	.map(
		([name, cmd]) =>
			`  ${colors.highlight(name.padEnd(15))} ${cmd.description}`,
	)
	.join("\n")}

${colors.subtitle("EXAMPLES:")}
  ${colors.muted("# Configure connection")}
  azdevops configure

  ${colors.muted("# Get work item with related items")}
  azdevops get 123 --depth 5 --cache

  ${colors.subtitle("# Get related work items")}
  azdevops related 123 --type parent

  ${colors.muted("# View comments")}
  azdevops comments 123

  ${colors.muted("# Check for changes since last fetch")}
  azdevops diff 123

  ${colors.muted("# Execute WIQL query")}
  azdevops query "SELECT * FROM WorkItems WHERE [System.State] = 'Active'"

${colors.subtitle("WORK ITEM TYPES:")}
  Task, User Story, Bug, Feature, Epic, Issue

${colors.subtitle("RELATION TYPES:")}
  parent, child, successor, predecessor, related, affects, affectedBy
`);
}

function printWorkItemTree(tree: WorkItemTree): void {
	const { root, related, attachments, comments } = tree;

	console.log(
		"\n" +
			colors.title(
				"╔══════════════════════════════════════════════════════════════════╗",
			),
	);
	console.log(
		colors.title("║") +
			` ${root.type} #${root.id}                                              ${colors.title("║")}`,
	);
	console.log(
		colors.title(
			"╚══════════════════════════════════════════════════════════════════╝",
		),
	);

	console.log("\n" + colors.highlight(root.title));
	console.log(
		colors.muted(
			`State: ${root.state} | Assigned: ${root.assignedTo || "Unassigned"}`,
		),
	);
	console.log(
		colors.muted(`Created: ${new Date(root.createdDate).toLocaleString()}`),
	);
	console.log(
		colors.muted(`Changed: ${new Date(root.changedDate).toLocaleString()}`),
	);

	if (root.tags && root.tags.length > 0) {
		console.log(colors.muted(`Tags: ${root.tags.join(", ")}`));
	}

	if (root.description && root.description.trim()) {
		console.log("\n" + colors.subtitle("Description:"));
		console.log(root.description);
	}

	// Relations
	if (root.relations.length > 0) {
		console.log("\n" + colors.subtitle("Relations:"));
		for (const rel of root.relations) {
			const targetId = extractWorkItemId(rel.url);
			const relType = getRelationLabel(rel.rel);
			if (targetId) {
				const target = related.get(targetId);
				const label = target
					? `[${target.type}] ${target.title}`
					: `ID: ${targetId}`;
				console.log(`  ${colors.highlight(relType)} → #${targetId} ${label}`);
			} else {
				console.log(`  ${colors.highlight(relType)} → ${rel.url}`);
			}
		}
	}

	// Related items
	if (related.size > 0) {
		console.log(
			"\n" + colors.subtitle(`Related Work Items (${related.size}):`),
		);
		for (const [id, item] of related) {
			console.log(
				`  ${colors.highlight(`#${id}`)} [${item.type}] ${item.state}`,
			);
			console.log(colors.muted(`     ${item.title}`));
		}
	}

	// Attachments
	if (attachments.length > 0) {
		console.log("\n" + colors.subtitle(`Attachments (${attachments.length}):`));
		for (const att of attachments) {
			const icon = att.isImage ? "🖼️" : "📎";
			console.log(`  ${icon} ${att.name} (${formatBytes(att.size)})`);
			if (att.isImage) {
				console.log(colors.muted(`     Link: ${att.url}`));
			}
		}
	}

	// Comments
	if (comments.length > 0) {
		console.log("\n" + colors.subtitle(`Comments (${comments.length}):`));
		for (const comment of comments.slice(0, 5)) {
			console.log(
				`  ${colors.highlight(comment.createdBy.displayName)} - ${new Date(comment.createdDate).toLocaleDateString()}`,
			);
			console.log(
				colors.muted(
					`     ${comment.text.slice(0, 100)}${comment.text.length > 100 ? "..." : ""}`,
				),
			);
		}
		if (comments.length > 5) {
			console.log(
				colors.muted(`  ... and ${comments.length - 5} more comments`),
			);
		}
	}

	console.log();
}

function printWorkItemDiff(diff: WorkItemDiff): void {
	console.log(
		"\n" +
			colors.title(`╔═══════════════════════════════════════════════════════╗`),
	);
	console.log(
		colors.title("║") +
			` Changes for Work Item #${diff.workItemId}                        ${colors.title("║")}`,
	);
	console.log(
		colors.title("╚═══════════════════════════════════════════════════════╝"),
	);

	if (!diff.hasChanges) {
		console.log("\n" + colors.success("✓ No changes detected"));
		return;
	}

	// Field changes
	if (diff.changes.length > 0) {
		console.log("\n" + colors.subtitle("Field Changes:"));
		for (const change of diff.changes) {
			console.log(`  ${colors.highlight(change.field)}:`);
			console.log(
				`    ${colors.warning("-")} ${JSON.stringify(change.oldValue)}`,
			);
			console.log(
				`    ${colors.success("+")} ${JSON.stringify(change.newValue)}`,
			);
		}
	}

	// Added relations
	if (diff.addedRelations.length > 0) {
		console.log("\n" + colors.success("Added Relations:"));
		for (const rel of diff.addedRelations) {
			console.log(
				`  + ${getRelationLabel(rel.rel)} → ${extractWorkItemId(rel.url) || rel.url}`,
			);
		}
	}

	// Removed relations
	if (diff.removedRelations.length > 0) {
		console.log("\n" + colors.warning("Removed Relations:"));
		for (const rel of diff.removedRelations) {
			console.log(
				`  - ${getRelationLabel(rel.rel)} → ${extractWorkItemId(rel.url) || rel.url}`,
			);
		}
	}

	// Added comments
	if (diff.addedComments.length > 0) {
		console.log(
			"\n" + colors.success(`New Comments (${diff.addedComments.length}):`),
		);
		for (const comment of diff.addedComments) {
			console.log(`  + ${comment.createdBy.displayName}:`);
			console.log(colors.muted(`    ${comment.text.slice(0, 200)}`));
		}
	}

	// Removed comments
	if (diff.removedComments.length > 0) {
		console.log(
			"\n" +
				colors.warning(`Deleted Comments (${diff.removedComments.length}):`),
		);
		for (const comment of diff.removedComments) {
			console.log(`  - ${comment.createdBy.displayName}:`);
			console.log(colors.muted(`    ${comment.text.slice(0, 200)}`));
		}
	}

	console.log();
}

// Helper functions
function extractWorkItemId(url: string): number | null {
	if (!url) return null;
	const match = url.match(/\/(\d+)$/);
	return match ? parseInt(match[1], 10) : null;
}

function getRelationLabel(relType: string): string {
	const labels: Record<string, string> = {
		"System.LinkTypes.Hierarchy-Forward": "parent",
		"System.LinkTypes.Hierarchy-Reverse": "child",
		"System.LinkTypes.Dependency-Forward": "successor",
		"System.LinkTypes.Dependency-Reverse": "predecessor",
		"System.LinkTypes.Related": "related",
		"Microsoft.VSTS.Common.Affects-Top": "affects",
		"Microsoft.VSTS.Common.AffectedBy-Top": "affectedBy",
		parent: "parent",
		child: "child",
	};
	return labels[relType] || relType;
}

function formatBytes(bytes: number): string {
	if (bytes === 0) return "0 B";
	const k = 1024;
	const sizes = ["B", "KB", "MB", "GB"];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return `${parseFloat((bytes / k ** i).toFixed(1))} ${sizes[i]}`;
}

// Main entry point
async function main(): Promise<void> {
	const args = process.argv.slice(2);

	if (args.length === 0) {
		printHelp();
		return;
	}

	const commandName = args[0];
	const commandArgs = args.slice(1);

	if (
		commandName === "help" ||
		commandName === "--help" ||
		commandName === "-h"
	) {
		printHelp();
		return;
	}

	const command = commands[commandName as keyof typeof commands];

	if (!command) {
		console.log(colors.error(`Unknown command: ${commandName}`));
		console.log(
			`Run '${colors.highlight("azdevops help")}' for usage information\n`,
		);
		process.exit(1);
	}

	try {
		await command.execute(commandArgs);
	} catch (error) {
		console.log(
			colors.error("\nError:"),
			error instanceof Error ? error.message : error,
		);
		process.exit(1);
	}
}

main();
