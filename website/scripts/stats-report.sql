SELECT day, page, source,
  SUM(CASE WHEN action='view' THEN hits ELSE 0 END) AS views,
  SUM(CASE WHEN action='ios' THEN hits ELSE 0 END) AS app_store,
  SUM(CASE WHEN action='android' THEN hits ELSE 0 END) AS google_play
FROM daily_counts
WHERE day >= date('now', '+9 hours', '-29 days')
GROUP BY day, page, source
ORDER BY day DESC, views DESC;
