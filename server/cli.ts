import { readFile, writeFile } from 'node:fs/promises';
import type { z } from 'zod';
import { gardenSchema, type Garden } from '../shared/garden.ts';
import { checkGarden } from '../shared/rules.ts';
import { readDataFolder } from './settings.ts';
import type { Store } from './store.ts';
import { THIS_COMPUTER } from './visitor.ts';

const USAGE = `Usage: npm run garden -- check <file>
       npm run garden -- import <file> [--replace]
       npm run garden -- export [<file>]`;

process.exitCode = await run(process.argv.slice(2));

async function run([command, ...args]: string[]): Promise<number> {
  const [file, ...rest] = args;
  if (command === 'check' && file !== undefined && rest.length === 0) {
    return (await check(file)) === null ? 1 : 0;
  }
  const files = args.filter((arg) => arg !== '--replace');
  const replaceCount = args.length - files.length;
  const replace = replaceCount === 1;
  const [path] = files;
  // Another word with two hyphens is a mistake and not the name of a file.
  const isCall = files.length <= 1 && replaceCount <= 1 && path?.startsWith('--') !== true;
  if (command === 'import' && isCall && path !== undefined) {
    return importFrom(path, replace);
  }
  if (command === 'export' && isCall && !replace) {
    return exportTo(path);
  }
  console.error(USAGE);
  return 2;
}

async function importFrom(path: string, replace: boolean): Promise<number> {
  const garden = await check(path);
  if (garden === null) {
    return 1;
  }
  return withStore((store) => {
    const who = { login: null, name: THIS_COMPUTER };
    const { change } = store.importGarden(garden, { who, replace });
    console.log(`Imported as change ${change.number}`);
    return 0;
  });
}

async function exportTo(path: string | undefined): Promise<number> {
  return withStore(async (store) => {
    const { garden } = store.read();
    if (garden === null) {
      return refuse('There is no garden yet.');
    }
    const text = JSON.stringify(garden, null, 2);
    if (path === undefined) {
      console.log(text);
      return 0;
    }
    try {
      await writeFile(path, `${text}\n`, { flag: 'wx' });
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      return refuse(`${path}: ${code === 'EEXIST' ? 'the file exists already' : message}`);
    }
    return 0;
  });
}

async function withStore(work: (store: Store) => number | Promise<number>): Promise<number> {
  // Only here, because `node:sqlite` may print a warning, which has no place in a `check`.
  const { openStore, StoreError } = await import('./store.ts');
  let store: Store | undefined;
  try {
    store = openStore(readDataFolder(process.env));
    return await work(store);
  } catch (error) {
    return refuse(
      error instanceof StoreError && error.code === 'garden_exists'
        ? 'There is a garden already. Add --replace to put this one in its place; the change can be undone.'
        : (error as Error).message,
    );
  } finally {
    store?.close();
  }
}

function refuse(text: string): number {
  // A text may quote a file with its line ends, and it has to stay one line.
  console.error(text.replace(/\s*[\r\n]\s*/g, ' '));
  return 1;
}

// The garden of the file, or null when it has errors.
async function check(path: string): Promise<Garden | null> {
  const read = await readGarden(path);
  if ('problems' in read) {
    read.problems.forEach(refuse);
    return null;
  }
  const { errors, remarks } = checkGarden(read.garden);
  for (const { at, text } of errors) {
    console.log(`error ${at}: ${text}`);
  }
  for (const { at, text } of remarks) {
    console.log(`remark ${at}: ${text}`);
  }
  const errorCount = errors.length === 0 ? 'No errors' : counted(errors.length, 'error');
  const remarkCount = remarks.length === 0 ? 'no remarks' : counted(remarks.length, 'remark');
  console.log(`${errorCount}, ${remarkCount}`);
  return errors.length === 0 ? read.garden : null;
}

async function readGarden(path: string): Promise<{ garden: Garden } | { problems: string[] }> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    return { problems: [`${path}: ${code === 'ENOENT' ? 'the file does not exist' : message}`] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { problems: [`${path}: not JSON: ${(error as SyntaxError).message}`] };
  }
  const parsed = gardenSchema.safeParse(json);
  return parsed.success
    ? { garden: parsed.data }
    : { problems: parsed.error.issues.flatMap(shapeProblems) };
}

function shapeProblems(issue: z.core.$ZodIssue): string[] {
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((key) => `${[...issue.path, key].join('.')}: unknown field`);
  }
  const at = issue.path.length === 0 ? 'the document' : issue.path.join('.');
  return [`${at}: ${issue.message}`];
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
