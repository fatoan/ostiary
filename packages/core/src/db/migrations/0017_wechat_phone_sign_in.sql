ALTER TABLE "oauth_client_branding" ADD COLUMN "wechat_phone_sign_in" boolean DEFAULT null;--> statement-breakpoint
CREATE UNIQUE INDEX "account_wechat_phone_openid_uidx" ON "account" USING btree ("account_id") WHERE provider_id = 'wechat-phone';--> statement-breakpoint
CREATE UNIQUE INDEX "account_wechat_phone_user_uidx" ON "account" USING btree ("user_id") WHERE provider_id = 'wechat-phone';