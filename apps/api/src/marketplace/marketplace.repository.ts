import type {
  CatalogCategory,
  CreateAreaInput,
  CreateServiceInput,
  CreateServicesBatchInput,
  ServicesBatchResult,
  ProviderAreaRecord,
  ProviderPage,
  ProviderServiceRecord,
  ProviderWorkspace,
  PublicProvider,
  UpdateAreaInput,
  UpdateProviderInput,
  UpdateServiceInput,
} from "@omini/shared";
import type { ParsedCatalogQuery } from "./validation";
export abstract class MarketplaceRepository {
  abstract createServicesBatch(
    userId: string,
    input: CreateServicesBatchInput,
  ): Promise<ServicesBatchResult>;
  abstract categories(): Promise<CatalogCategory[]>;
  /** viewerId hides providers blocked by or blocking the viewer. */
  abstract list(
    query: ParsedCatalogQuery,
    viewerId?: string,
  ): Promise<ProviderPage>;
  abstract detail(
    id: string,
    viewerId?: string,
  ): Promise<PublicProvider | null>;
  abstract own(userId: string): Promise<ProviderWorkspace>;
  abstract updateProfile(
    userId: string,
    input: UpdateProviderInput,
  ): Promise<ProviderWorkspace>;
  abstract createService(
    userId: string,
    input: CreateServiceInput,
  ): Promise<ProviderServiceRecord>;
  abstract updateService(
    userId: string,
    id: string,
    input: UpdateServiceInput,
  ): Promise<ProviderServiceRecord>;
  abstract createArea(
    userId: string,
    input: CreateAreaInput,
  ): Promise<ProviderAreaRecord>;
  abstract updateArea(
    userId: string,
    id: string,
    input: UpdateAreaInput,
  ): Promise<ProviderAreaRecord>;
}
