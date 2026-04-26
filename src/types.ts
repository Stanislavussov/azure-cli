/**
 * Core types for Azure DevOps work item tracking
 */

export interface AzureConfig {
	organizationUrl: string;
	project: string;
	pat?: string;
	lastSync?: string;
}

export interface WorkItem {
	id: number;
	rev: number;
	type: string;
	title: string;
	description?: string;
	state: string;
	assignedTo?: string;
	createdBy?: string;
	createdDate: string;
	changedDate: string;
	priority?: number;
	tags?: string[];
	iterationPath?: string;
	areaPath?: string;
	url: string;
	relations: WorkItemRelation[];
	fields: Record<string, unknown>;
}

export interface WorkItemRelation {
	rel: string;
	url: string;
	attributes?: {
		isLocked?: boolean;
		name?: string;
		comment?: string;
	};
}

export interface WorkItemComment {
	id: number;
	workItemId: number;
	text: string;
	createdBy: {
		displayName: string;
		uniqueName: string;
	};
	createdDate: string;
	modifiedDate: string;
	isDeleted: boolean;
}

export interface WorkItemAttachment {
	id: string;
	workItemId: number;
	name: string;
	url: string;
	contentType: string;
	size: number;
	createdDate: string;
	isImage: boolean;
}

export interface WorkItemTree {
	root: WorkItem;
	related: Map<number, WorkItem>;
	attachments: WorkItemAttachment[];
	comments: WorkItemComment[];
}

export interface WorkItemDiff {
	workItemId: number;
	changes: {
		field: string;
		oldValue: unknown;
		newValue: unknown;
	}[]; // eslint-disable-line @typescript-eslint/no-explicit-any
	addedRelations: WorkItemRelation[];
	removedRelations: WorkItemRelation[];
	addedComments: WorkItemComment[];
	removedComments: WorkItemComment[];
	hasChanges: boolean;
}

export interface CachedWorkItemStore {
	workItems: Map<number, WorkItem>;
	comments: Map<number, WorkItemComment[]>;
	attachments: Map<number, WorkItemAttachment[]>;
	lastUpdated: string;
}
