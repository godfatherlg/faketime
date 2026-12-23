/**
 * Close every tab created in the dedicated faketime test vault.
 * Usage: node scripts/test-obsidian-cleanup.mjs <port>
 */
const port = process.argv[2] ?? '9222';

async function getPages() {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.filter((target) => target.type === 'page');
}

async function connect(page) {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (!message.id || !pending.has(message.id)) return;
        const request = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) request.reject(new Error(JSON.stringify(message.error)));
        else request.resolve(message.result);
    };
    await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
        const result = await send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
        });
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result.value;
    };
    return { ws, evaluate };
}

const pages = await getPages();
const main = pages.find((page) => page.url.includes('index.html'));
let tabsBefore = 0;
let tabsAfter = 0;
let sideLeaves = 0;
let closedWindows = 0;

const countContentLeaves = `(() => {
    let count = 0;
    app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.getRoot() === app.workspace.rootSplit) count++;
    });
    return count;
})()`;

if (main) {
    const { ws, evaluate } = await connect(main);
    try {
        tabsBefore = await evaluate(countContentLeaves);
        await evaluate(`(async () => {
            const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
            for (let round = 0; round < 12; round++) {
                const leaves = [];
                app.workspace.iterateAllLeaves((leaf) => {
                    if (leaf.getRoot() === app.workspace.rootSplit) leaves.push(leaf);
                });
                if (leaves.length === 0) break;
                for (const leaf of leaves) leaf.detach();
                await wait(120);
            }
            document.querySelectorAll('.modal-container').forEach((modal) => modal.remove());
            return true;
        })()`);
        await new Promise((resolve) => setTimeout(resolve, 500));
        tabsAfter = await evaluate(countContentLeaves);
        sideLeaves = await evaluate(`(() => {
            let count = 0;
            app.workspace.iterateAllLeaves((leaf) => {
                if (leaf.getRoot() !== app.workspace.rootSplit) count++;
            });
            return count;
        })()`);
        try {
            await evaluate(`(() => {
                const win = require('electron').remote.getCurrentWindow();
                win.maximize();
                return win.isMaximized();
            })()`);
        } catch { }
    } finally {
        ws.close();
    }
}

for (const page of pages) {
    if (page === main) continue;
    try {
        const { ws, evaluate } = await connect(page);
        try {
            await evaluate('window.close()');
            closedWindows++;
        } finally {
            ws.close();
        }
    } catch { }
}

console.log(JSON.stringify({ tabsBefore, tabsAfter, sideLeaves, closedWindows }, null, 2));
