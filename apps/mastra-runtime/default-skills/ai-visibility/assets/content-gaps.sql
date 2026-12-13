WITH prompts AS (
  SELECT id, json_extract(cells, '$.prompt') AS prompt,
         json_extract(cells, '$.settings') AS settings, json_extract(cells, '$.engine') AS engine,
         coalesce(json_extract(cells, '$.business_value'), 'normal') AS importance
  FROM rows WHERE table_id = '__NAMESPACE__-prompts' AND json_extract(cells, '$.revision') = '__REVISION__'
), samples AS (
  SELECT p.*, r.id AS run_id, json_extract(r.cells, '$.started_at') AS sampled_at,
         json_extract(r.cells, '$.mentioned') = 0 AS absent,
         json_extract(r.cells, '$.domain_cited') = 0 AND json_array_length(json_extract(r.cells, '$.citations')) > 0 AS uncited,
         EXISTS (SELECT 1 FROM json_each(json_extract(r.cells, '$.brand_scores')) AS rival
                 WHERE json_extract(rival.value,'$.own') = 0
                   AND json_extract(rival.value,'$.position') < json_extract(r.cells,'$.position')) AS outranked,
         json_extract(r.cells, '$.domain_cited') = 0 AND EXISTS (
           SELECT 1 FROM json_each(json_extract(r.cells, '$.brand_scores')) AS rival
           WHERE json_extract(rival.value,'$.own') = 0 AND json_extract(rival.value,'$.domain_cited') = 1
         ) AS rival_cited
  FROM rows r JOIN prompts p ON p.prompt = json_extract(r.cells,'$.prompt') AND p.settings = json_extract(r.cells,'$.settings')
  WHERE r.table_id = '__NAMESPACE__-runs' AND json_extract(r.cells,'$.revision') = '__REVISION__'
    AND json_extract(r.cells,'$.status') = 'answered'
    AND (__DAYS__ = 0 OR date(json_extract(r.cells,'$.started_at')) >= date('now','-' || (__DAYS__ - 1) || ' days'))
), evidence AS (
  SELECT *, (absent OR coalesce(uncited, 0) OR outranked) AS weak,
         row_number() OVER (PARTITION BY id ORDER BY
           (absent OR coalesce(uncited, 0) OR outranked) DESC, rival_cited DESC, outranked DESC, sampled_at DESC, run_id) AS evidence_order
  FROM samples
), gaps AS (
  SELECT id AS prompt_id, prompt, engine, settings, importance, count(*) AS reviewed, sum(weak) AS affected,
         sum(absent) AS absent, sum(coalesce(uncited,0)) AS uncited, sum(outranked) AS outranked, sum(rival_cited) AS rival_cited,
         max(CASE WHEN evidence_order=1 THEN run_id END) AS evidence_run_id
  FROM evidence GROUP BY id HAVING sum(weak) > 0
), priorities AS (
  SELECT *, CASE
    WHEN affected < 2 THEN 'verify'
    WHEN importance = 'high' AND affected * 2 >= reviewed THEN 'high'
    WHEN importance <> 'low' AND affected * 2 >= reviewed THEN 'medium'
    ELSE 'low' END AS priority
  FROM gaps
)
SELECT * FROM priorities ORDER BY
  CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
  affected * 1.0 / reviewed DESC, affected DESC, rival_cited DESC, prompt_id LIMIT 100
