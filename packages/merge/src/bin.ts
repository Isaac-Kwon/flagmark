#!/usr/bin/env node
import { main } from "./cli";

process.exitCode = main(process.argv.slice(2), {
  stdout: (s) => void process.stdout.write(s),
  stderr: (s) => void process.stderr.write(s),
  cwd: process.cwd(),
});
