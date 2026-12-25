/**
 * Hooks for a future paid tier. Nothing here talks to a server, and no implementation ships today.
 * The app only ever asks these registries what is available, so adding a provider needs no UI rewrite.
 */
import type { ImportDraft } from '../import/types';

export interface SyncProvider {
  id: string; label: string;
  /** Receives an already-encrypted export (see backup/crypto.ts). A sync service must never see plain data. */
  push(encrypted: string, baseRevision: string | null): Promise<{ revision: string }>;
  pull(sinceRevision: string | null): Promise<{ revision: string; encrypted: string } | null>;
}
export interface BrokerConnector {
  id: string; label: string;
  connect(): Promise<void>;
  /** Drafts go through the same review screen as file imports: nothing is saved without confirmation. */
  fetchHoldings(): Promise<ImportDraft[]>;
}
export type Feature = 'cloud_sync' | 'broker_auto_import';
export interface Entitlements { has(f: Feature): boolean }

export const syncProviders: SyncProvider[] = [];
export const brokerConnectors: BrokerConnector[] = [];
export let entitlements: Entitlements = { has: () => false };
export const setEntitlements = (e: Entitlements) => { entitlements = e; };
