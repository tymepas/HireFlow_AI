-- Two more audit actions. Only adds: no table, column or existing row changes.
-- PostgreSQL cannot use a new enum value in the transaction that adds it, so keep
-- anything that writes these actions out of this migration.
ALTER TYPE "AuditAction" ADD VALUE 'JOB_REQUIREMENTS_APPROVED' AFTER 'JOB_ANALYZED';
ALTER TYPE "AuditAction" ADD VALUE 'JOB_ANALYSIS_FAILED' AFTER 'JOB_ANALYZED';
