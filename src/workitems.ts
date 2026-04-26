/**
 * Work Item service - fetch, cache, and diff work items
 */

import chalk from "chalk";
import { exec } from "child_process";
import * as diff from "diff";
import ora, { type Ora } from "ora";
import { promisify } from "util";
import { config } from "./config.js";
import type {
	CachedWorkItemStore,
	WorkItem,
	WorkItemAttachment,
	WorkItemComment,
	WorkItemDiff,
	WorkItemRelation,
	WorkItemTree,
} from "./types.js";

const execAsync = promisify(exec);

export class WorkItemService {
	private spinner: Ora | null = null;

	/**
	 * Fetch a work item by ID with all related items, comments, and attachments
	 */
	async getWorkItem(id: number, depth = 3): Promise<WorkItemTree> {
		const azureConfig = config.getAzureConfig();
		if (!azureConfig)
			throw new Error("Not configured. Run: azdevops configure");

		this.spinner = ora(`Fetching work item ${id}...`).start();

		try {
			// Fetch root work item with full details
			const root = await this.fetchWorkItem(id);

			// Fetch related work items up to specified depth
			const related = new Map<number, WorkItem>();
			await this.fetchRelatedWorkItems(root, related, depth, 0);

			// Fetch comments and attachments for root
			const comments = await this.fetchComments(id);
			const attachments = await this.fetchAttachments(id);

			// Also fetch for all related items
			for (const relatedId of related.keys()) {
				const relComments = await this.fetchComments(relatedId);
				const relAttachments = await this.fetchAttachments(relatedId);
				if (relComments.length) comments.push(...relComments);
				if (relAttachments.length) attachments.push(...relAttachments);
			}

			this.spinner.succeed(
				`Fetched work item ${id} with ${related.size} related items`,
			);

			return { root, related, attachments, comments };
		} catch (error) {
			this.spinner?.fail(`Failed to fetch work item ${id}`);
			throw error;
		}
	}

	private async fetchWorkItem(id: number): Promise<WorkItem> {
		const azureConfig = config.getAzureConfig()!;
		const output = await this.runAz(
			`az boards work-item show --id ${id} --organization "${azureConfig.organizationUrl}" --output json`,
		);
		const raw = JSON.parse(output);
		return this.parseWorkItem(raw);
	}

	private async fetchRelatedWorkItems(
		item: WorkItem,
		collected: Map<number, WorkItem>,
		maxDepth: number,
		currentDepth: number,
	): Promise<void> {
		if (currentDepth >= maxDepth) return;

		for (const relation of item.relations) {
			const relatedId = this.extractWorkItemId(relation.url);
			if (!relatedId || collected.has(relatedId)) continue;

			try {
				const related = await this.fetchWorkItem(relatedId);
				collected.set(relatedId, related);
				await this.fetchRelatedWorkItems(
					related,
					collected,
					maxDepth,
					currentDepth + 1,
				);
			} catch {
				// Skip if relation target is not accessible
			}
		}
	}

	private async fetchComments(workItemId: number): Promise<WorkItemComment[]> {
		const azureConfig = config.getAzureConfig()!;

		try {
			const output = await this.runAz(
				`az boards work-item relation list ${workItemId} --organization "${azureConfig.organizationUrl}" --relation-type comments --output json`,
			);
			const raw = JSON.parse(output);

			if (!raw || !Array.isArray(raw) || raw.length === 0) return [];

			return raw.map((c: Record<string, unknown>) => ({
				id: (c.id as number) || 0,
				workItemId,
				text:
					((c.attributes as Record<string, unknown>)?.newValue as string) || "",
				createdBy: {
					displayName:
						((c.attributes as Record<string, unknown>)?.from as string) ||
						"Unknown",
					uniqueName:
						((c.attributes as Record<string, unknown>)?.from as string) ||
						"unknown@email.com",
				},
				createdDate:
					((c.attributes as Record<string, unknown>)?.createdDate as string) ||
					new Date().toISOString(),
				modifiedDate:
					((c.attributes as Record<string, unknown>)?.revisedDate as string) ||
					new Date().toISOString(),
				isDeleted: false,
			}));
		} catch {
			return [];
		}
	}

	private async fetchAttachments(
		workItemId: number,
	): Promise<WorkItemAttachment[]> {
		const azureConfig = config.getAzureConfig()!;

		try {
			const output = await this.runAz(
				`az boards work-item attachment list --work-item-id ${workItemId} --organization "${azureConfig.organizationUrl}" --output json`,
			);
			const raw = JSON.parse(output);

			if (!raw || !Array.isArray(raw) || raw.length === 0) return [];

			return raw.map((a: Record<string, unknown>) => ({
				id: ((a.attributes as Record<string, unknown>)?.id as string) || "",
				workItemId,
				name:
					((a.attributes as Record<string, unknown>)?.name as string) ||
					"unknown",
				url: (a.url as string) || "",
				contentType:
					((a.attributes as Record<string, unknown>)?.contentType as string) ||
					"application/octet-stream",
				size: ((a.attributes as Record<string, unknown>)?.size as number) || 0,
				createdDate:
					((a.attributes as Record<string, unknown>)?.createdDate as string) ||
					new Date().toISOString(),
				isImage: this.isImageContentType(
					((a.attributes as Record<string, unknown>)?.contentType as string) ||
						"",
				),
			}));
		} catch {
			return [];
		}
	}

	/**
	 * Get related work items for a given work item
	 */
	async getRelatedWorkItems(
		id: number,
		relationType?: string,
	): Promise<WorkItem[]> {
		const azureConfig = config.getAzureConfig();
		if (!azureConfig)
			throw new Error("Not configured. Run: azdevops configure");

		this.spinner = ora(`Fetching related items for ${id}...`).start();

		try {
			const args = [
				`az boards work-item relation list ${id}`,
				`--organization "${azureConfig.organizationUrl}"`,
				`--project "${azureConfig.project}"`,
				"--output json",
			];

			if (relationType) {
				args.push(`--relation-type ${relationType}`);
			}

			const output = await this.runAz(args.join(" "));
			const raw = JSON.parse(output);

			const relatedIds = (raw || [])
				.map((r: Record<string, unknown>) =>
					this.extractWorkItemId(r.url as string),
				)
				.filter((id: unknown): id is number => id !== null);

			if (relatedIds.length === 0) {
				this.spinner.succeed("No related items found");
				return [];
			}

			// Batch fetch related items
			const idsArg = relatedIds.join(",");
			const batchOutput = await this.runAz(
				`az boards work-item batch get --ids ${idsArg} --organization "${azureConfig.organizationUrl}" --output json`,
			);
			const items = JSON.parse(batchOutput);

			this.spinner.succeed(`Found ${items.length} related items`);
			return items.map((item: Record<string, unknown>) =>
				this.parseWorkItem(item),
			);
		} catch (error) {
			this.spinner?.fail("Failed to fetch related items");
			throw error;
		}
	}

	/**
	 * Execute a WIQL query and return matching work items
	 */
	async queryWorkItems(wiql: string): Promise<WorkItem[]> {
		const azureConfig = config.getAzureConfig();
		if (!azureConfig)
			throw new Error("Not configured. Run: azdevops configure");

		this.spinner = ora("Executing query...").start();

		try {
			const output = await this.runAz(
				`az boards query --wiql "${wiql.replace(/"/g, '\\"')}" --organization "${azureConfig.organizationUrl}" --project "${azureConfig.project}" --output json`,
			);
			const result = JSON.parse(output);

			if (!result.workItems || result.workItems.length === 0) {
				this.spinner.succeed("Query returned no results");
				return [];
			}

			// Fetch full work item details
			const ids = result.workItems.map((w: { id: number }) => w.id);
			const batchOutput = await this.runAz(
				`az boards work-item batch get --ids ${ids.join(",")} --organization "${azureConfig.organizationUrl}" --output json`,
			);
			const items = JSON.parse(batchOutput);

			this.spinner.succeed(`Query returned ${items.length} items`);
			return items.map((item: Record<string, unknown>) =>
				this.parseWorkItem(item),
			);
		} catch (error) {
			this.spinner?.fail("Query failed");
			throw error;
		}
	}

	/**
	 * Cache current state of work items
	 */
	async cacheWorkItems(tree: WorkItemTree): Promise<void> {
		const cache: CachedWorkItemStore = {
			workItems: new Map(),
			comments: new Map(),
			attachments: new Map(),
			lastUpdated: new Date().toISOString(),
		};

		// Cache root
		cache.workItems.set(tree.root.id, tree.root);

		// Cache related
		for (const [, item] of tree.related) {
			cache.workItems.set(item.id, item);
		}

		// Group comments by work item
		for (const comment of tree.comments) {
			const existing = cache.comments.get(comment.workItemId) || [];
			existing.push(comment);
			cache.comments.set(comment.workItemId, existing);
		}

		// Group attachments by work item
		for (const attachment of tree.attachments) {
			const existing = cache.attachments.get(attachment.workItemId) || [];
			existing.push(attachment);
			cache.attachments.set(attachment.workItemId, existing);
		}

		config.setCache(cache);

		// Update last sync
		const azureConfig = config.getAzureConfig();
		if (azureConfig) {
			azureConfig.lastSync = new Date().toISOString();
			config.setAzureConfig(azureConfig);
		}

		console.log(chalk.green(`✓ Cached ${cache.workItems.size} work items`));
	}

	/**
	 * Get cached data
	 */
	getCachedData(): CachedWorkItemStore | null {
		return config.getCache();
	}

	/**
	 * Compare current state with cached state and return diff
	 */
	async getWorkItemDiff(id: number): Promise<WorkItemDiff | null> {
		const cache = config.getCache();
		if (!cache) {
			console.log(chalk.yellow(`⚠ No cached data. Run: azdevops get ${id}`));
			return null;
		}

		const cachedWorkItem = cache.workItems.get(id);
		if (!cachedWorkItem) {
			console.log(
				chalk.yellow(`⚠ Work item ${id} not in cache. Run: azdevops get ${id}`),
			);
			return null;
		}

		// Fetch current state
		const current = await this.getWorkItem(id, 1);
		const currentWorkItem = current.root;

		const diffResult: WorkItemDiff = {
			workItemId: id,
			changes: [],
			addedRelations: [],
			removedRelations: [],
			addedComments: [],
			removedComments: [],
			hasChanges: false,
		};

		// Compare fields
		const fieldsToCompare = [
			"title",
			"state",
			"assignedTo",
			"priority",
			"iterationPath",
			"areaPath",
			"description",
		];

		for (const field of fieldsToCompare) {
			const oldVal = (cachedWorkItem as unknown as Record<string, unknown>)[
				field
			];
			const newVal = (currentWorkItem as unknown as Record<string, unknown>)[
				field
			];

			if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
				diffResult.changes.push({ field, oldValue: oldVal, newValue: newVal });
				diffResult.hasChanges = true;
			}
		}

		// Compare relations
		const cachedRelationUrls = new Set(
			cachedWorkItem.relations.map((r) => r.url),
		);
		const currentRelationUrls = new Set(
			currentWorkItem.relations.map((r) => r.url),
		);

		for (const rel of currentWorkItem.relations) {
			if (!cachedRelationUrls.has(rel.url)) {
				diffResult.addedRelations.push(rel);
				diffResult.hasChanges = true;
			}
		}

		for (const rel of cachedWorkItem.relations) {
			if (!currentRelationUrls.has(rel.url)) {
				diffResult.removedRelations.push(rel);
				diffResult.hasChanges = true;
			}
		}

		// Compare comments
		const cachedComments = cache.comments.get(id) || [];
		const currentComments = current.comments;

		const cachedCommentTexts = new Set(
			cachedComments.map((c) => `${c.id}:${c.text}`),
		);
		const currentCommentTexts = new Set(
			currentComments.map((c) => `${c.id}:${c.text}`),
		);

		for (const comment of currentComments) {
			if (!cachedCommentTexts.has(`${comment.id}:${comment.text}`)) {
				diffResult.addedComments.push(comment);
				diffResult.hasChanges = true;
			}
		}

		for (const comment of cachedComments) {
			if (!currentCommentTexts.has(`${comment.id}:${comment.text}`)) {
				diffResult.removedComments.push(comment);
				diffResult.hasChanges = true;
			}
		}

		return diffResult;
	}

	// Helper methods
	private parseWorkItem(raw: Record<string, unknown>): WorkItem {
		const fields = (raw.fields as Record<string, unknown>) || {};

		return {
			id: raw.id as number,
			rev: (raw.rev as number) || 1,
			type: (fields["System.WorkItemType"] as string) || "Unknown",
			title: (fields["System.Title"] as string) || "",
			description: fields["System.Description"] as string,
			state: (fields["System.State"] as string) || "Unknown",
			assignedTo: this.extractDisplayName(fields["System.AssignedTo"]),
			createdBy: this.extractDisplayName(fields["System.CreatedBy"]),
			createdDate: (fields["System.CreatedDate"] as string) || "",
			changedDate: (fields["System.ChangedDate"] as string) || "",
			priority: fields["Microsoft.VSTS.Common.Priority"] as number,
			tags: this.parseTags(fields["System.Tags"]),
			iterationPath: fields["System.IterationPath"] as string,
			areaPath: fields["System.AreaPath"] as string,
			url: raw.url as string,
			relations: this.parseRelations(
				(raw.relations as Array<Record<string, unknown>>) || [],
			),
			fields,
		};
	}

	private parseRelations(
		raw: Array<Record<string, unknown>>,
	): WorkItemRelation[] {
		return raw.map((r) => ({
			rel: (r.rel as string) || "",
			url: (r.url as string) || "",
			attributes: r.attributes as WorkItemRelation["attributes"],
		}));
	}

	private extractWorkItemId(url: string): number | null {
		if (!url) return null;
		const match = url.match(/\/(\d+)$/);
		return match ? parseInt(match[1], 10) : null;
	}

	private extractDisplayName(value: unknown): string | undefined {
		if (!value) return undefined;
		if (typeof value === "string") return value;
		if (typeof value === "object") {
			return (value as Record<string, unknown>).displayName as string;
		}
		return String(value);
	}

	private parseTags(tags: unknown): string[] {
		if (!tags) return [];
		if (Array.isArray(tags)) return tags.map(String);
		return String(tags).split(";").filter(Boolean);
	}

	private isImageContentType(contentType: string): boolean {
		return (
			contentType.startsWith("image/") ||
			/\.(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(contentType)
		);
	}

	private async runAz(command: string): Promise<string> {
		const { stdout } = await execAsync(command, {
			encoding: "utf8",
			maxBuffer: 10 * 1024 * 1024,
		});
		return stdout;
	}
}

export const workItemService = new WorkItemService();
