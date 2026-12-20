-- READ ONLY. Run as omini_app, only after the separately authorized TEST migration/GRANTs.
-- Phase 3.4 (ledger + payables + outside services + "Onde comprou?" + clients + receipts): confirms least-privilege grants, that every
-- protection trigger exists and is enabled, and that every CHECK/FK is
-- trusted. Writes nothing.
SET NOCOUNT ON;
IF DB_NAME() <> N'OminiDB' THROW 51060, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT, CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51061, 'Only isolated TCP port 15433.', 1;
IF ORIGINAL_LOGIN() <> N'omini_app' THROW 51062, 'Use the restricted runtime identity.', 1;
IF IS_ROLEMEMBER(N'db_owner')=1 OR IS_ROLEMEMBER(N'db_datawriter')=1 THROW 51063, 'Runtime has a prohibited broad role.', 1;
DECLARE @bad INT, @triggers INT, @untrusted INT;
;WITH expected AS (
 SELECT * FROM (VALUES
 (N'dbo.FinanceEntry',N'SELECT',CAST(NULL AS NVARCHAR(128)),1),
 (N'dbo.FinanceEntry',N'INSERT',NULL,1),
 (N'dbo.FinanceEntry',N'DELETE',NULL,1),
 (N'dbo.FinanceEntry',N'UPDATE',N'amountCents',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'occurredOn',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'description',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'category',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'paymentMethod',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'clientName',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'status',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'dueOn',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'receivedOn',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'paidOn',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'supplierName',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'clientId',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'deletedAt',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'version',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'updatedAt',1),
 (N'dbo.FinanceEntry',N'UPDATE',N'id',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'userId',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'kind',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'requestId',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'createdAt',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'groupId',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'installment',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'installments',0),
 (N'dbo.FinanceEntry',N'UPDATE',N'jobId',0),
 (N'dbo.FinanceEntryRevision',N'SELECT',NULL,1),
 (N'dbo.FinanceEntryRevision',N'INSERT',NULL,1),
 (N'dbo.FinanceEntryRevision',N'DELETE',NULL,1),
 (N'dbo.FinanceEntryRevision',N'UPDATE',NULL,0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'amountCents',0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'action',0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'version',0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'paidOn',0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'supplierName',0),
 (N'dbo.FinanceEntryRevision',N'UPDATE',N'clientId',0),
 (N'dbo.FinanceJob',N'SELECT',NULL,1),
 (N'dbo.FinanceJob',N'INSERT',NULL,1),
 (N'dbo.FinanceJob',N'DELETE',NULL,1),
 (N'dbo.FinanceJob',N'UPDATE',NULL,0),
 (N'dbo.FinanceJob',N'UPDATE',N'name',0),
 (N'dbo.FinanceJob',N'UPDATE',N'userId',0),
 (N'dbo.FinanceClient',N'SELECT',NULL,1),
 (N'dbo.FinanceClient',N'INSERT',NULL,1),
 (N'dbo.FinanceClient',N'DELETE',NULL,1),
 (N'dbo.FinanceClient',N'UPDATE',N'name',1),
 (N'dbo.FinanceClient',N'UPDATE',N'document',1),
 (N'dbo.FinanceClient',N'UPDATE',N'version',1),
 (N'dbo.FinanceClient',N'UPDATE',N'updatedAt',1),
 (N'dbo.FinanceClient',N'UPDATE',N'id',0),
 (N'dbo.FinanceClient',N'UPDATE',N'userId',0),
 (N'dbo.FinanceClient',N'UPDATE',N'idempotencyKey',0),
 (N'dbo.FinanceClient',N'UPDATE',N'payloadHash',0),
 (N'dbo.FinanceClient',N'UPDATE',N'createdAt',0),
 (N'dbo.FinanceIssuer',N'SELECT',NULL,1),
 (N'dbo.FinanceIssuer',N'INSERT',NULL,1),
 (N'dbo.FinanceIssuer',N'DELETE',NULL,1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'name',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'document',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'city',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'state',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'version',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'updatedAt',1),
 (N'dbo.FinanceIssuer',N'UPDATE',N'userId',0),
 (N'dbo.FinanceIssuer',N'UPDATE',N'createdAt',0),
 (N'dbo.FinanceReceipt',N'SELECT',NULL,1),
 (N'dbo.FinanceReceipt',N'INSERT',NULL,1),
 (N'dbo.FinanceReceipt',N'DELETE',NULL,1),
 (N'dbo.FinanceReceipt',N'UPDATE',N'canceledAt',1),
 (N'dbo.FinanceReceipt',N'UPDATE',N'cancelReason',1),
 (N'dbo.FinanceReceipt',N'UPDATE',N'id',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'userId',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'entryId',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'number',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'code',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'amountCents',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'paidOn',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'description',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'payerName',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'payerDocument',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'paymentMethod',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'issuerName',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'issuerDocument',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'city',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'state',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'issuedAt',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'idempotencyKey',0),
 (N'dbo.FinanceReceipt',N'UPDATE',N'payloadHash',0)
 ) e(objectName,permissionName,columnName,allowed)
)
SELECT @bad=COUNT(*) FROM expected
WHERE COALESCE(CASE WHEN columnName IS NULL THEN HAS_PERMS_BY_NAME(objectName,N'OBJECT',permissionName)
 ELSE HAS_PERMS_BY_NAME(objectName,N'OBJECT',permissionName,columnName,N'COLUMN') END,-1)<>allowed;
SELECT @triggers=COUNT(*) FROM sys.triggers t
WHERE t.is_disabled=0 AND t.parent_id IN (OBJECT_ID(N'dbo.FinanceEntry'),OBJECT_ID(N'dbo.FinanceEntryRevision'),OBJECT_ID(N'dbo.FinanceJob'),OBJECT_ID(N'dbo.FinanceClient'),OBJECT_ID(N'dbo.FinanceIssuer'),OBJECT_ID(N'dbo.FinanceReceipt'))
 AND t.name IN (N'FinanceEntry_RequestOwner',N'FinanceEntry_JobOwner',N'FinanceEntry_ClientOwner',N'FinanceEntry_ReceiptLock',N'FinanceEntry_Immutable',N'FinanceEntry_PurgeGuard',N'FinanceRevision_Consistent',N'FinanceRevision_AppendOnly',N'FinanceRevision_PurgeGuard',N'FinanceJob_PurgeGuard',N'FinanceClient_Immutable',N'FinanceClient_PurgeGuard',N'FinanceReceipt_Consistent',N'FinanceReceipt_Immutable',N'FinanceReceipt_PurgeGuard',N'FinanceIssuer_Immutable',N'FinanceIssuer_PurgeGuard');
SELECT @untrusted=(SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id IN (OBJECT_ID(N'dbo.FinanceEntry'),OBJECT_ID(N'dbo.FinanceEntryRevision'),OBJECT_ID(N'dbo.FinanceJob'),OBJECT_ID(N'dbo.FinanceClient'),OBJECT_ID(N'dbo.FinanceIssuer'),OBJECT_ID(N'dbo.FinanceReceipt')) AND (is_not_trusted=1 OR is_disabled=1))
 +(SELECT COUNT(*) FROM sys.foreign_keys WHERE parent_object_id IN (OBJECT_ID(N'dbo.FinanceEntry'),OBJECT_ID(N'dbo.FinanceEntryRevision'),OBJECT_ID(N'dbo.FinanceJob'),OBJECT_ID(N'dbo.FinanceClient'),OBJECT_ID(N'dbo.FinanceIssuer'),OBJECT_ID(N'dbo.FinanceReceipt')) AND (is_not_trusted=1 OR is_disabled=1));
SELECT @bad AS permissionMismatches, @triggers AS enabledProtectionTriggers, @untrusted AS untrustedConstraints;
IF @bad<>0 THROW 51064, 'Runtime permissions differ from the reviewed least-privilege policy.', 1;
IF @triggers<>17 THROW 51065, 'A finance protection trigger is missing or disabled.', 1;
IF @untrusted<>0 THROW 51066, 'A finance CHECK or foreign key is disabled or not trusted.', 1;
-- Does not GRANT or REVOKE anything. Review inherited roles/ownership with the DBA on failure.
