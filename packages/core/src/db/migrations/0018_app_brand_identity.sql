ALTER TABLE "oauth_client_branding" ADD COLUMN "brand_name" text;--> statement-breakpoint
ALTER TABLE "oauth_client_branding" ADD COLUMN "brand_footer" text;--> statement-breakpoint
ALTER TABLE "oauth_client_branding" ADD COLUMN "brand_mark_content_type" text;--> statement-breakpoint
ALTER TABLE "oauth_client_branding" ADD COLUMN "brand_mark_data" "bytea";