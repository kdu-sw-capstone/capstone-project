ALTER TABLE sites ADD COLUMN block_timing VARCHAR(8) NULL;
ALTER TABLE sites ADD CONSTRAINT chk_sites_block_timing CHECK (
    block_timing IS NULL OR (access_policy = 'BLOCK' AND block_timing IN ('FOCUS', 'ALWAYS'))
);
