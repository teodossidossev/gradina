import { readFile } from 'node:fs/promises';
import type { z } from 'zod';
import { gardenSchema, type Garden } from '../shared/garden.ts';
import { checkGarden } from '../shared/rules.ts';

const USAGE = 'Usage: npm run garden -- check <file>';

const [command, file, ...rest] = process.argv.slice(2);

if (command === 'check' && file !== undefined && rest.length === 0) {
  process.exitCode = await check(file);
} else {
  console.error(USAGE);
  process.exitCode = 2;
}

async function check(path: string): Promise<number> {
  const read = await readGarden(path);
  if ('problems' in read) {
    for (const problem of read.problems) {
      // A problem may quote the file with its line ends, and it has to stay one line.
      console.error(problem.replace(/\s*[\r\n]\s*/g, ' '));
    }
    return 1;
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
  return errors.length === 0 ? 0 : 1;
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
