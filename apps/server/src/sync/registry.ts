import { retailCommands } from '../domain/retail';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...retailCommands,
};
