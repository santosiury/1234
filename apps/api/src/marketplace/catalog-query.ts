import { Prisma } from "@prisma/client";
import type { ParsedCatalogQuery } from "./validation";
// All search comparisons deliberately use one SQL Server CI/AI collation, regardless
// of the database default. LIKE metacharacters are literals, never caller SQL.
export function literalPattern(value: string) {
  return `%${value.replace(/~/g, "~~").replace(/[%_\[]/g, "~$&")}%`;
}
export function catalogWhere(
  query: ParsedCatalogQuery,
  viewerId?: string,
): Prisma.Sql {
  const conditions = [
    Prisma.sql`p.[isActive] = 1 AND u.[isActive] = 1`,
    // Moderation hides (B6): a provider-wide hide removes the whole profile.
    Prisma.sql`NOT EXISTS (SELECT 1 FROM [dbo].[CatalogHide] hp WHERE hp.[providerId] = p.[id] AND hp.[serviceId] IS NULL AND hp.[liftedAt] IS NULL)`,
    Prisma.sql`EXISTS (SELECT 1 FROM [dbo].[ProviderService] s INNER JOIN [dbo].[ServiceCategory] c ON c.[id] = s.[categoryId] WHERE s.[providerId] = p.[id] AND s.[isActive] = 1 AND c.[isActive] = 1 AND NOT EXISTS (SELECT 1 FROM [dbo].[CatalogHide] hs WHERE hs.[serviceId] = s.[id] AND hs.[liftedAt] IS NULL))`,
  ];
  if (query.categoryId)
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM [dbo].[ProviderService] s INNER JOIN [dbo].[ServiceCategory] c ON c.[id] = s.[categoryId] WHERE s.[providerId] = p.[id] AND s.[isActive] = 1 AND c.[isActive] = 1 AND NOT EXISTS (SELECT 1 FROM [dbo].[CatalogHide] hs WHERE hs.[serviceId] = s.[id] AND hs.[liftedAt] IS NULL) AND c.[id] = ${query.categoryId})`,
    );
  if (query.q) {
    const pattern = literalPattern(query.q);
    // The service matching the text must belong to the selected category.
    // Professional-name matches still qualify through the category EXISTS above.
    const category = query.categoryId
      ? Prisma.sql`AND c.[id] = ${query.categoryId}`
      : Prisma.empty;
    conditions.push(
      Prisma.sql`(p.[professionalName] COLLATE Latin1_General_100_CI_AI LIKE ${pattern} ESCAPE N'~' OR EXISTS (SELECT 1 FROM [dbo].[ProviderService] s INNER JOIN [dbo].[ServiceCategory] c ON c.[id] = s.[categoryId] WHERE s.[providerId] = p.[id] AND s.[isActive] = 1 AND c.[isActive] = 1 AND NOT EXISTS (SELECT 1 FROM [dbo].[CatalogHide] hs WHERE hs.[serviceId] = s.[id] AND hs.[liftedAt] IS NULL) ${category} AND (s.[title] COLLATE Latin1_General_100_CI_AI LIKE ${pattern} ESCAPE N'~' OR c.[name] COLLATE Latin1_General_100_CI_AI LIKE ${pattern} ESCAPE N'~')))`,
    );
  }
  // Blocks hide the pair from each other, whoever blocked.
  if (viewerId)
    conditions.push(
      Prisma.sql`NOT EXISTS (SELECT 1 FROM [dbo].[UserBlock] b WHERE b.[removedAt] IS NULL AND ((b.[blockerId] = ${viewerId} AND b.[blockedId] = p.[userId]) OR (b.[blockerId] = p.[userId] AND b.[blockedId] = ${viewerId})))`,
    );
  const area = [Prisma.sql`a.[providerId] = p.[id] AND a.[isActive] = 1`];
  if (query.city)
    area.push(
      Prisma.sql`a.[city] COLLATE Latin1_General_100_CI_AI = ${query.city}`,
    );
  if (query.state)
    area.push(
      Prisma.sql`a.[state] COLLATE Latin1_General_100_CI_AI = ${query.state}`,
    );
  conditions.push(
    Prisma.sql`EXISTS (SELECT 1 FROM [dbo].[ProviderServiceArea] a WHERE ${Prisma.join(area, " AND ")})`,
  );
  return Prisma.join(conditions, " AND ");
}
