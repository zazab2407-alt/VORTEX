import { apiGet, apiSend } from './http';
import type { Fit, LengthUnit, MeasurementKey, WeightUnit } from '../utils/sizeFinder';

export interface Range { min: number; max: number }
export interface ChartData {
  name: string; brand: string; sizeSystem: string; unit: LengthUnit;
  measurements: { key: MeasurementKey; required: boolean; instructions: string }[];
  sizes: { label: string; ranges: Partial<Record<MeasurementKey, Range>> }[];
  fitNotes: string; fits: Fit[];
}
export type ProductChart = { available: true; chart: ChartData } | { available: false; reason: 'no_chart' | 'one_size' };
export interface Recommendation {
  status: 'recommended' | 'insufficient_data' | 'out_of_range' | 'no_chart';
  size?: string; confidence: 'high' | 'medium' | 'low' | 'insufficient'; fit: Fit; reason: string; fitNote?: string; fitNotes?: string; regularSize?: string;
  matched?: { key: MeasurementKey; position: 'below' | 'within' | 'above' }[];
  missing: MeasurementKey[]; available?: boolean; alternative?: { size: string; reason: string } | null;
}
export interface RecommendationRequest {
  productId: string; color: string | null; fit: Fit; lengthUnit: LengthUnit; weightUnit: WeightUnit; measurements: Partial<Record<string, number>>;
}

export const sizeFinderService = {
  async chart(slug: string, signal?: AbortSignal) { return (await apiGet<ProductChart>(`/products/${encodeURIComponent(slug)}/size-chart`, { signal })).data; },
  async recommend(body: RecommendationRequest, signal?: AbortSignal) { return (await apiSend<Recommendation>('POST', '/size-recommendations', body, { signal })).data; },
};

// ---- Admin
export interface AdminSizeChart extends ChartData { id: string; target: 'men' | 'women' | 'unisex'; category: string | null; products: string[]; isActive: boolean; updatedAt: string }
export type SizeChartInput = Omit<AdminSizeChart, 'id' | 'updatedAt'>;

export const adminSizeCharts = {
  async list(signal?: AbortSignal) { return (await apiGet<AdminSizeChart[]>('/admin/size-charts', { signal })).data; },
  async create(input: SizeChartInput) { return (await apiSend<AdminSizeChart>('POST', '/admin/size-charts', input)).data; },
  async update(id: string, patch: Partial<SizeChartInput>) { return (await apiSend<AdminSizeChart>('PATCH', `/admin/size-charts/${id}`, patch)).data; },
  async remove(id: string) { await apiSend('DELETE', `/admin/size-charts/${id}`); },
};
