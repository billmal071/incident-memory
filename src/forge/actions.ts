import type { Ports } from '../core/ports';
import { ForgeConfluence } from './confluence';
import { makeHandlers } from './handlers';
import { ForgeJira } from './jira';
import { KvsChanges, KvsStore } from './storage';

export function forgePorts(): Ports {
  return { jira: new ForgeJira(), confluence: new ForgeConfluence(), changes: new KvsChanges(), store: new KvsStore() };
}

export const { findSimilarIncidents, findRunbooks, findRecentChanges, investigate, getInvestigation, fetchComments, draftPostmortem } = makeHandlers(forgePorts);
