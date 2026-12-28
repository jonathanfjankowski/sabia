<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        DB::statement('GRANT SELECT, DELETE ON personal_access_tokens TO sabia_internal');
        DB::statement('GRANT ALL ON personal_access_tokens TO sabia_bypass');
        DB::statement("DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = 'personal_access_tokens_id_seq') THEN
                GRANT USAGE, SELECT ON SEQUENCE personal_access_tokens_id_seq TO sabia_internal;
                GRANT USAGE, SELECT ON SEQUENCE personal_access_tokens_id_seq TO sabia_bypass;
            END IF;
        END $$;");
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        DB::statement('REVOKE ALL ON personal_access_tokens FROM sabia_internal');
        DB::statement('REVOKE ALL ON personal_access_tokens FROM sabia_bypass');
        DB::statement("DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = 'personal_access_tokens_id_seq') THEN
                REVOKE ALL ON SEQUENCE personal_access_tokens_id_seq FROM sabia_internal;
                REVOKE ALL ON SEQUENCE personal_access_tokens_id_seq FROM sabia_bypass;
            END IF;
        END $$;");
    }
};
