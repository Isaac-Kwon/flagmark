#!/usr/bin/env node
import { attachMain } from "./attach";

process.exitCode = attachMain(process.argv.slice(2), {
  stdout: (s) => void process.stdout.write(s),
  stderr: (s) => void process.stderr.write(s),
  cwd: process.cwd(),
});
