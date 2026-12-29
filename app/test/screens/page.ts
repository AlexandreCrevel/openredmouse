// Drives the page, with its fake mouse, in WebKitGTK: the engine of the program. The clicks and the keys
// come from WebKitWebDriver, so the page receives the same events as from a person.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const ROOT = join(import.meta.dirname, '../../../dist');
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
/** Tauri uses webkit2gtk-4.1, while the driver may start another version by default. */
const BROWSER = [
  '/usr/lib/webkit2gtk-4.1/MiniBrowser', // Arch
  '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', // Debian, Ubuntu
  '/usr/libexec/webkit2gtk-4.1/MiniBrowser', // Fedora
].find((path) => existsSync(path));

export const KEYS = { tab: '\ue004', enter: '\ue007', escape: '\ue00c', backspace: '\ue003' };
export const at = (key: string): string => `[data-key="${key}"]`;

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as { port: number }).port;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  server.close();
  return port;
}

const files = createServer((request, response) => {
  const path = request.url === '/' ? '/index.html' : request.url!;
  readFile(join(ROOT, path)).then(
    (body) => response.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? '' }).end(body),
    () => response.writeHead(404).end(),
  );
});

export type Page = Awaited<ReturnType<typeof openPage>>;

export async function openPage() {
  const url = `http://127.0.0.1:${await listen(files)}/`;
  const port = await freePort();
  const driver = spawn('WebKitWebDriver', ['--host=127.0.0.1', `--port=${port}`], {
    stdio: 'ignore',
    // In English, and without a graphics card.
    env: { ...process.env, LC_ALL: 'C.UTF-8', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_DMABUF_RENDERER: '1' },
  });
  let missing: Error | undefined;
  driver.on('error', (e) => (missing = e));

  async function call<T>(method: string, path: string, body?: object): Promise<T> {
    const headers = { 'Content-Type': 'application/json' };
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: JSON.stringify(body) });
    const { value } = (await response.json()) as { value: T };
    if (!response.ok) throw new Error(`${path}: ${(value as { message: string }).message}`);
    return value;
  }

  const stop = (): void => {
    driver.kill();
    files.close();
  };
  const start = async (): Promise<string> => {
    for (let tries = 0; !(await call('GET', '/status').catch(() => null)); tries++) {
      if (missing) throw new Error('WebKitWebDriver is missing, see CONTRIBUTING.md', { cause: missing });
      if (tries === 50) throw new Error('WebKitWebDriver does not answer');
      await wait(100);
    }
    const options = BROWSER ? { 'webkitgtk:browserOptions': { binary: BROWSER, args: ['--automation'] } } : {};
    const body = { capabilities: { alwaysMatch: options } };
    return `/session/${(await call<{ sessionId: string }>('POST', '/session', body)).sessionId}`;
  };
  const session = await start().catch((e: unknown) => {
    stop();
    throw e;
  });

  const act = async (id: string, type: string, actions: object[]): Promise<void> => {
    await call('POST', `${session}/actions`, { actions: [{ id, type, actions }] });
    await wait(50);
  };

  const page = {
    /** Runs the body of a function in the page. */
    js: <T>(script: string): Promise<T> => call('POST', `${session}/execute/sync`, { script, args: [] }),

    /** Waits until an expression holds. */
    async until(expression: string): Promise<void> {
      for (let tries = 0; tries < 200; tries++) {
        if (await page.js(`return Boolean(${expression})`)) return;
        await wait(50);
      }
      throw new Error(`Never true: ${expression}`);
    },

    /** Starts afresh: nothing is kept between two loads of the preview. */
    async load(): Promise<void> {
      await call('POST', `${session}/url`, { url });
      await page.until(`window.state?.device && !state.busy && document.querySelector('.studio')`);
      await page.js(`window.errors = [];
        for (const name of ['error', 'unhandledrejection'])
          addEventListener(name, (e) => errors.push(String(e.message ?? e.reason)));`);
    },

    async click(selector: string): Promise<void> {
      await page.until(`document.querySelector('${selector}')`);
      const [x, y] = await page.js<number[]>(`const e = document.querySelector('${selector}');
        e.scrollIntoView({ block: 'center' });
        const box = e.getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2].map(Math.round);`);
      await act('mouse', 'pointer', [
        { type: 'pointerMove', x, y, duration: 0 },
        { type: 'pointerDown', button: 0 },
        { type: 'pause', duration: 60 },
        { type: 'pointerUp', button: 0 },
      ]);
    },

    type: (text: string): Promise<void> =>
      act(
        'keyboard',
        'key',
        [...text].flatMap((value) => [
          { type: 'keyDown', value },
          { type: 'keyUp', value },
        ]),
      ),

    /** Replaces the text of a field, and leaves the focus in it. */
    async fill(selector: string, text: string): Promise<void> {
      await page.click(selector);
      await page.js(`document.querySelector('${selector}').select()`);
      await page.type(text || KEYS.backspace);
    },

    async close(): Promise<void> {
      await call('DELETE', session);
      stop();
    },
  };
  return page;
}
