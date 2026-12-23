/**
 * Minimal Obsidian runtime for tests. The npm package ships types only, so
 * Vitest aliases `obsidian` here. Only the few globals our testable modules
 * touch are stubbed.
 */
export function getLanguage(): string {
    return 'en';
}

export const moment = {
    locale: () => 'en',
};

export class Notice {
    static messages: string[] = [];

    constructor(message: string) {
        Notice.messages.push(message);
    }
}

export function normalizePath(path: string): string {
    return path.replace(/\\/g, '/').replace(/\/+/g, '/');
}
