-- AlterTable
ALTER TABLE "GalleryItem" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'WORK';


-- Só os dois tipos usados pelo site.
ALTER TABLE "GalleryItem" ADD CONSTRAINT "GalleryItem_kind_valid" CHECK ("kind" IN ('WORK', 'SPACE'));
