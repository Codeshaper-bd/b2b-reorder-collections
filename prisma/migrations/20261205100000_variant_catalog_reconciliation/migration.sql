ALTER TABLE "ProductVariant"
  ADD COLUMN "lastSeenCatalogRunId" TEXT,
  ADD COLUMN "missingFromCatalog" BOOLEAN NOT NULL DEFAULT false;
