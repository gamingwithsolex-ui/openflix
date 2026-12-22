use crate::models::Genre;
use std::collections::HashSet;

pub fn normalize_search_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn levenshtein_distance(a: &str, b: &str) -> usize {
    let a_chars: Vec<char> = a.chars().collect();
    let b_chars: Vec<char> = b.chars().collect();
    if a_chars.is_empty() {
        return b_chars.len();
    }
    if b_chars.is_empty() {
        return a_chars.len();
    }

    let mut prev: Vec<usize> = (0..=b_chars.len()).collect();
    let mut curr = vec![0usize; b_chars.len() + 1];

    for (i, &ac) in a_chars.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &bc) in b_chars.iter().enumerate() {
            let cost = usize::from(ac != bc);
            curr[j + 1] = (curr[j] + 1).min(prev[j + 1] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[b_chars.len()]
}

pub fn score_title_similarity(query: &str, candidate: &str) -> f64 {
    let q = normalize_search_text(query);
    let t = normalize_search_text(candidate);
    if q.is_empty() || t.is_empty() {
        return 0.0;
    }
    if q == t {
        return 1.0;
    }
    let q_len = q.chars().count();
    let t_len = t.chars().count();
    if t.contains(&q) {
        return 0.86 + ((q_len as f64 / t_len.max(1) as f64) * 0.12).min(0.12);
    }

    let full_sim = 1.0 - (levenshtein_distance(&q, &t) as f64 / q_len.max(t_len).max(1) as f64);
    let q_tokens: Vec<&str> = q.split_whitespace().filter(|s| !s.is_empty()).collect();
    let t_tokens: Vec<&str> = t.split_whitespace().filter(|s| !s.is_empty()).collect();

    let mut best_window_sim = 0.0_f64;
    let multi_word_factor = if q_tokens.len() == 1 && t_tokens.len() > 1 {
        0.85
    } else {
        1.0
    };
    for i in 0..t_tokens.len() {
        let single = t_tokens[i];
        let s_len = single.chars().count();
        let single_sim =
            (1.0 - (levenshtein_distance(&q, single) as f64 / q_len.max(s_len).max(1) as f64))
                * multi_word_factor;
        if single_sim > best_window_sim {
            best_window_sim = single_sim;
        }
        if i + 1 < t_tokens.len() {
            let pair = format!("{} {}", single, t_tokens[i + 1]);
            let p_len = pair.chars().count();
            let pair_sim =
                1.0 - (levenshtein_distance(&q, &pair) as f64 / q_len.max(p_len).max(1) as f64);
            if pair_sim > best_window_sim {
                best_window_sim = pair_sim;
            }
        }
    }

    let mut token_sum = 0.0_f64;
    for qt in &q_tokens {
        let qt_len = qt.chars().count();
        let mut best_token = 0.0_f64;
        for tt in &t_tokens {
            let sim = if tt.starts_with(qt) {
                0.9
            } else {
                let tt_len = tt.chars().count();
                1.0 - (levenshtein_distance(qt, tt) as f64 / qt_len.max(tt_len).max(1) as f64)
            };
            if sim > best_token {
                best_token = sim;
            }
        }
        token_sum += best_token;
    }
    let token_avg_sim = if q_tokens.is_empty() {
        0.0
    } else {
        (token_sum / q_tokens.len() as f64) * 0.95
    };

    full_sim.max(best_window_sim).max(token_avg_sim)
}

pub fn score_titles_batch(query: &str, candidates: &[String]) -> Vec<f64> {
    candidates
        .iter()
        .map(|cand| score_title_similarity(query, cand))
        .collect()
}

pub fn build_fallback_search_queries(query: &str) -> Vec<String> {
    let normalized = normalize_search_text(query);
    if normalized.is_empty() {
        return Vec::new();
    }
    let words: Vec<&str> = normalized
        .split_whitespace()
        .filter(|w| w.len() >= 2)
        .collect();
    let mut candidates: Vec<String> = Vec::new();

    if let Some(&longest) = words.iter().max_by_key(|w| w.len())
        && longest.len() >= 4
        && longest != normalized
    {
        candidates.push(longest.to_string());
    }

    let primary = words.first().copied().unwrap_or(normalized.as_str());
    let char_len = primary.chars().count();
    if char_len >= 4 {
        let long_prefix = (char_len - 1).min((((char_len as f64) * 0.58).ceil() as usize).max(4));
        let short_prefix = (((char_len as f64) * 0.45).floor() as usize).max(3);
        let lp: String = primary.chars().take(long_prefix.max(4).min(char_len - 1)).collect();
        candidates.push(lp.clone());
        if short_prefix < lp.chars().count() {
            candidates.push(primary.chars().take(short_prefix).collect());
        }
    } else if char_len == 3 {
        candidates.push(primary.chars().take(2).collect());
    }

    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter(|c| c.len() >= 2 && c != &normalized && seen.insert(c.clone()))
        .take(3)
        .collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct MatchedGenre {
    pub id: i64,
    pub name: String,
    pub include_movie: bool,
    pub include_tv: bool,
    pub score: f64,
}

pub fn match_genres_from_query(
    query: &str,
    movie_genres: &[Genre],
    tv_genres: &[Genre],
) -> Vec<MatchedGenre> {
    let q = normalize_search_text(query);
    if q.len() < 2 {
        return Vec::new();
    }

    let mut by_id: std::collections::HashMap<i64, MatchedGenre> = std::collections::HashMap::new();
    let entries = movie_genres
        .iter()
        .map(|g| (g, true))
        .chain(tv_genres.iter().map(|g| (g, false)));

    for (g, is_movie) in entries {
        let norm_name = normalize_search_text(&g.name);
        if norm_name.is_empty() {
            continue;
        }
        let is_substring = norm_name.contains(&q) || q.contains(&norm_name);
        let sim = score_title_similarity(&q, &g.name);
        if !is_substring && sim < 0.78 {
            continue;
        }
        let score = if norm_name == q {
            2.0
        } else if is_substring {
            1.5 + (q.len() as f64 / norm_name.len().max(1) as f64)
        } else {
            sim
        };

        by_id
            .entry(g.id)
            .and_modify(|existing| {
                if is_movie {
                    existing.include_movie = true;
                } else {
                    existing.include_tv = true;
                }
                if score > existing.score {
                    existing.score = score;
                }
            })
            .or_insert(MatchedGenre {
                id: g.id,
                name: g.name.clone(),
                include_movie: is_movie,
                include_tv: !is_movie,
                score,
            });
    }

    let mut out: Vec<MatchedGenre> = by_id.into_values().collect();
    out.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn similarity_prefers_typo_match() {
        let close = score_title_similarity("incption", "Inception");
        let far = score_title_similarity("incption", "Finding Nemo");
        assert!(close > 0.70, "expected high similarity for typo, got {close}");
        assert!(close > far);
    }

    #[test]
    fn fallback_queries_handles_multiword_and_typos() {
        let q = build_fallback_search_queries("the matrix reloded");
        assert!(!q.is_empty());
        assert!(q.iter().any(|item| item == "reloded" || item.starts_with("mat")));
    }

    #[test]
    fn genre_matching_merges_movie_and_tv() {
        let mg = vec![Genre {
            id: 28,
            name: "Action".to_string(),
        }];
        let tg = vec![Genre {
            id: 28,
            name: "Action".to_string(),
        }];
        let matched = match_genres_from_query("act", &mg, &tg);
        assert_eq!(matched.len(), 1);
        assert!(matched[0].include_movie && matched[0].include_tv);
    }
}
