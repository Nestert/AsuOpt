WITH latest AS MATERIALIZED (
      SELECT d.id,d.name,d.created_by,
        (SELECT v.id FROM document_versions v WHERE v.document_id=d.id ORDER BY v.version_number DESC,v.id DESC LIMIT 1) AS version_id
      FROM documents d WHERE d.project_id=:projectId
    ), base AS MATERIALIZED (
      SELECT l.*,COALESCE(r.status,'draft') AS status,r.due_date,
        COALESCE(r.executor_ids,'[]') AS executors,COALESCE(r.reviewer_ids,'[]') AS reviewers,COALESCE(r.decisions,'[]') AS decisions,
        CASE WHEN COALESCE(r.status,'draft')='draft' THEN
          (SELECT r2.version_id FROM document_versions v2 JOIN document_reviews r2 ON r2.version_id=v2.id
           WHERE v2.document_id=l.id AND v2.id<>l.version_id AND r2.status<>'draft'
           ORDER BY v2.version_number DESC,v2.id DESC LIMIT 1)
          WHEN r.status='returned' THEN l.version_id ELSE NULL END AS correction_review_id
      FROM latest l LEFT JOIN document_reviews r ON r.version_id=l.version_id
    ), flags AS MATERIALIZED (
      SELECT b.*,CASE WHEN b.status<>'approved' AND b.due_date IS NOT NULL AND b.due_date < :today THEN 1 ELSE 0 END AS overdue,
        CASE WHEN EXISTS(SELECT 1 FROM document_reviews cr,json_each(cr.decisions) dec
          WHERE cr.version_id=b.correction_review_id AND cr.status='returned'
          AND json_extract(dec.value,'$.decision')='returned' AND julianday(json_extract(dec.value,'$.decidedAt')) IS NOT NULL)
          THEN 1 ELSE 0 END AS correction_active
      FROM base b
    ), filtered AS MATERIALIZED (
      SELECT f.id,f.name FROM flags f
      WHERE (:status = 'all' OR f.status=:status) AND (:overdue = 0 OR f.overdue=1)
      AND (:mine = 0 OR
        (f.status='in_review' AND EXISTS(SELECT 1 FROM json_each(f.reviewers) p WHERE CAST(p.value AS INTEGER)=:userId)
         AND NOT EXISTS(SELECT 1 FROM json_each(f.decisions) dec WHERE CAST(json_extract(dec.value,'$.reviewerId') AS INTEGER)=:userId))
        OR (f.status IN ('draft','returned') AND
           (EXISTS(SELECT 1 FROM json_each(f.executors) p WHERE CAST(p.value AS INTEGER)=:userId)
            OR (json_array_length(f.executors)=0 AND f.created_by=:userId)))
        OR EXISTS(SELECT 1 FROM document_versions v JOIN document_annotations a ON a.version_id=v.id
          LEFT JOIN document_remarks rr ON rr.annotation_id=a.id WHERE v.document_id=f.id AND
          ((rr.annotation_id IS NULL AND a.author_id=:userId)
            OR (rr.status='open' AND rr.assignee_id=:userId)
            OR (rr.status='awaiting_verification' AND a.author_id=:userId))))
    )
    SELECT (SELECT count(*) FROM filtered) AS total,
      (SELECT json_group_array(id) FROM (SELECT id FROM filtered ORDER BY name,id LIMIT :pageSize OFFSET :offset)) AS ids,
      count(*) AS documents,COALESCE(sum(status='in_review'),0) AS inReview,
      COALESCE(sum(correction_active),0) AS correctionActive,COALESCE(sum(status='approved'),0) AS approved,
      COALESCE(sum(overdue),0) AS overdue FROM flags
