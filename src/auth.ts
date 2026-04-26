/**
 * Authentication module for Azure DevOps
 * Opens browser for OAuth login
 */

import chalk from "chalk";
import { exec, spawn } from "child_process";
import open from "open";
import ora, { type Ora } from "ora";
import * as readline from "readline";
import { promisify } from "util";
import { config } from "./config.js";
import type { AzureConfig } from "./types.js";

const execAsync = promisify(exec);

export class Auth {
	private spinner: Ora | null = null;

	async configure(): Promise<void> {
		const orgUrl = await this.prompt("Azure DevOps URL:");

		console.log(chalk.bold("\n📋 Authentication:\n"));
		console.log("1. Browser");
		console.log("2. Enter PAT\n");

		const authChoice = await this.prompt("Select (1/2):");

		if (authChoice === "2") {
			const pat = await this.prompt("PAT:", true);
			await this.loginWithPat(orgUrl, pat);
		} else {
			await this.deviceCodeFlow(orgUrl);
		}

		const azureConfig: AzureConfig = {
			organizationUrl: orgUrl,
			project: "",
			lastSync: new Date().toISOString(),
		};

		config.setAzureConfig(azureConfig);
		console.log(chalk.green("\n✅ Configured!\n"));
	}

	private async deviceCodeFlow(orgUrl: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const child = spawn(
				"az",
				["login", "--use-device-code", "--allow-no-subscriptions"],
				{ stdio: "inherit" },
			);
			child.on("close", (code) => {
				if (code !== 0) return reject(new Error("az login failed"));
				const devops = spawn(
					"az",
					["devops", "login", "--organization", orgUrl],
					{ stdio: "inherit" },
				);
				devops.on("close", (c) =>
					c === 0 ? resolve() : reject(new Error("az devops login failed")),
				);
				devops.on("error", () => reject(new Error("az devops login failed")));
			});
			child.on("error", () => reject(new Error("az login failed")));
		});
	}

	private async loginWithPat(orgUrl: string, pat: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const child = spawn("az", ["devops", "login", "--organization", orgUrl], {
				stdio: "inherit",
			});
			child.stdin?.write(pat);
			child.stdin?.end();
			child.on("close", (c) =>
				c === 0 ? resolve() : reject(new Error("az devops login failed")),
			);
			child.on("error", () => reject(new Error("az devops login failed")));
		});
	}

	async openBrowserAuth(): Promise<void> {
		if (!config.isConfigured()) {
			throw new Error("Not configured. Run: azdevops configure");
		}

		const azureConfig = config.getAzureConfig()!;

		// Generate device code URL
		const deviceUrl = `https://login.microsoftonline.com/common/oauth2/devicecode?resource=${encodeURIComponent(
			azureConfig.organizationUrl,
		)}`;

		console.log(chalk.bold("\n🔐 Browser Authentication\n"));
		console.log("1. Opening browser for authentication...\n");

		await open(deviceUrl);

		console.log("2. Complete the login in your browser");
		console.log("3. Return here when done\n");

		// Try to login via Azure CLI
		this.spinner = ora("Verifying authentication...").start();

		try {
			await execAsync(
				`az devops login --organization ${azureConfig.organizationUrl}`,
				{
					encoding: "utf8",
				},
			);
			this.spinner.succeed("Authentication verified!");
		} catch {
			this.spinner?.fail("Please authenticate via browser and try again");
		}
	}

	private async verifyConnection(): Promise<void> {
		this.spinner = ora("Verifying connection...").start();

		try {
			const { stdout } = await execAsync(
				`az devops project list --organization ${config.getAzureConfig()?.organizationUrl} --top 1 --output json`,
				{ encoding: "utf8" },
			);
			const parsed = JSON.parse(stdout);
			if (parsed.value && parsed.value.length > 0) {
				this.spinner?.succeed(`Connected to: ${parsed.value[0].name}`);
			} else {
				this.spinner?.warn("Connected but no projects found");
			}
		} catch {
			this.spinner?.fail("Connection failed");
			throw new Error("Failed to verify connection. Check your credentials.");
		}
	}

	private prompt(message: string, _password = false): Promise<string> {
		return new Promise((resolve) => {
			const rl = readline.createInterface({
				input: process.stdin,
				output: process.stdout,
			});

			rl.question(`${message} `, (answer: string) => {
				rl.close();
				resolve(answer);
			});
		});
	}

	async checkAuth(): Promise<boolean> {
		if (!config.isConfigured()) return false;

		try {
			const azureConfig = config.getAzureConfig()!;
			await execAsync(
				`az devops project list --organization ${azureConfig.organizationUrl} --top 1`,
				{ encoding: "utf8" },
			);
			return true;
		} catch {
			return false;
		}
	}

	async logout(): Promise<void> {
		if (!config.isConfigured()) {
			console.log(chalk.yellow("Not configured."));
			return;
		}

		const azureConfig = config.getAzureConfig()!;

		try {
			await execAsync(
				`az devops logout --organization ${azureConfig.organizationUrl}`,
			);
			console.log(chalk.green("Logged out successfully."));
		} catch {
			console.log(
				chalk.yellow("Logout completed (some errors may have occurred)."),
			);
		}

		config.setAzureConfig({ organizationUrl: "", project: "" });
	}
}

export const auth = new Auth();
