/**
 * Configuration management for Azure DevOps CLI
 * Stores organization URL, project, PAT, and cached data
 */

import Conf from "conf";
import type { AzureConfig, CachedWorkItemStore } from "./types.js";

export class Config {
	private store: Conf;

	constructor() {
		this.store = new Conf({
			projectName: "azdevops-cli",
		});
	}

	getAzureConfig(): AzureConfig | null {
		return this.store.get("azure", null) as AzureConfig | null;
	}

	setAzureConfig(config: AzureConfig): void {
		this.store.set("azure", config);
	}

	getCache(): CachedWorkItemStore | null {
		const cache = this.store.get("cache") as CachedWorkItemStore | null;
		if (!cache) return null;

		return {
			workItems: new Map(
				Object.entries(cache.workItems || {}).map(([k, v]) => [Number(k), v]),
			),
			comments: new Map(
				Object.entries(cache.comments || {}).map(([k, v]) => [Number(k), v]),
			),
			attachments: new Map(
				Object.entries(cache.attachments || {}).map(([k, v]) => [Number(k), v]),
			),
			lastUpdated: cache.lastUpdated || "",
		};
	}

	setCache(cache: CachedWorkItemStore): void {
		this.store.set("cache", {
			workItems: Object.fromEntries(cache.workItems),
			comments: Object.fromEntries(cache.comments),
			attachments: Object.fromEntries(cache.attachments),
			lastUpdated: cache.lastUpdated,
		});
	}

	clearCache(): void {
		this.store.delete("cache");
	}

	isConfigured(): boolean {
		const config = this.getAzureConfig();
		return !!config?.organizationUrl;
	}
}

export const config = new Config();
