import type { Table } from 'dexie';
import type { AuditLine, PricedLine } from '@fieldbeat/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Territory { id: string; code: string; name: string; currency: 'USD' | 'CDF' | 'EUR' | 'XAF'; cycleStart: string; geofenceM: number; kmRate: number; dailyKmCap: number }
export interface Store { id: string; code: string; territoryCode: string; channel: string; lat: number; lng: number; weeks: number[]; weekday: number; repCode: string }
export interface Sku { id: string; code: string; label: string; category: string; price: number; rrp: number; priceToleranceBps: number; targetShareBps: number; buyNGetOne: number }
export interface VanStock { id: string; repCode: string; sku: string; qty: number }
export interface Visit extends Pending {
  id: string; storeCode: string; territoryCode: string; repCode: string; visitDay: string; checkInAt: string; checkOutAt: string | null;
  lat: number; lng: number; distanceM: number; status: 'ON_SITE' | 'OFF_SITE'; reason: string | null; review: 'NONE' | 'PENDING' | 'ACCEPTED' | 'REJECTED';
}
export interface Audit extends Pending { id: string; visitId: string; lines: AuditLine[]; score: number; availabilityBps?: number; shareBps?: number; priceComplianceBps?: number; outOfStock?: string[]; offPrice?: string[] }
export interface Order extends Pending { id: string; visitId: string; storeCode: string; repCode: string; lines: PricedLine[]; total: number }
export interface Claim extends Pending { id: string; repCode: string; day: string; km?: number; amount?: number; capped?: boolean; status: string }

class FieldbeatDb extends BaseDb {
  declare territories: Table<Territory, string>;
  declare stores: Table<Store, string>;
  declare skus: Table<Sku, string>;
  declare vanStock: Table<VanStock, string>;
  declare visits: Table<Visit, string>;
  declare audits: Table<Audit, string>;
  declare orders: Table<Order, string>;
  declare claims: Table<Claim, string>;

  constructor() {
    super('fieldbeat');
    this.version(1).stores({
      ...BASE_STORES,
      territories: 'id',
      stores: 'id, territoryCode, repCode',
      skus: 'id, category',
      vanStock: 'id, repCode',
      visits: 'id, [repCode+visitDay], storeCode, review',
      audits: 'id, visitId',
      orders: 'id, visitId, repCode',
      claims: 'id, repCode',
    });
  }
}

export const db = new FieldbeatDb();

export const ENTITY_TABLES: Record<string, string> = {
  territory: 'territories',
  store: 'stores',
  sku: 'skus',
  vanStock: 'vanStock',
  visit: 'visits',
  audit: 'audits',
  order: 'orders',
  claim: 'claims',
};
