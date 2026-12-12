// Explicit Node preloader. Changes only this process's environment.
import { configureRuntime } from './runtime-config.mjs';
configureRuntime(process.env);
