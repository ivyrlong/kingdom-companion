-- AlterTable
ALTER TABLE "ImageAsset" ADD COLUMN     "ageGroups" "AgeGroup"[] DEFAULT ARRAY[]::"AgeGroup"[];
