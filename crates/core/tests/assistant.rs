//! What an AI assistant from outside gets to see, and what becomes of its suggestions.

mod common;

use common::*;
use relecta_core::*;
use serde_json::{json, Value};

const STORY: &str = "I never felt safe there. Blåbær 😀 på øya.\nLater I met one nurse who listened.\nShe said: I never\nfelt safe there.";

fn ask(p: &mut Person, tool: &str, takes: Value) -> Value {
    p.project.answer(tool, takes).unwrap()
}

fn refused(p: &mut Person, tool: &str, takes: Value) -> String {
    p.project.answer(tool, takes).unwrap_err().to_string()
}

fn version(p: &mut Person) -> String {
    ask(p, "read_codebook", json!({}))["version"].as_str().unwrap().into()
}

/// A project with a longer source. Returns its ID as an assistant knows it.
fn story() -> (Team, Id, String) {
    let mut t = team();
    let id = t.ana.project.add_source(page("Interview 2", STORY), PDF).unwrap();
    (t, id, id.brief())
}

fn suggest(p: &mut Person, source: &str, codings: Value) -> Vec<Value> {
    let codebook_version = version(p);
    let said = ask(p, "suggest_codings", json!({"source": source, "codebook_version": codebook_version, "codings": codings}));
    said["results"].as_array().unwrap().clone()
}

fn results(said: &[Value]) -> Vec<&str> {
    said.iter().map(|r| r["result"].as_str().unwrap()).collect()
}

fn new_code(name: &str) -> Value {
    json!({"name": name, "definition": "When someone hears them", "why_no_existing_code_fits": "Nothing about being heard"})
}

#[test]
fn nothing_private_comes_out_of_any_tool() {
    let (mut t, source, _) = story();
    let p = &mut t.ana;
    let code = p.project.add_code("Safety", RED, None).unwrap();
    p.project.add_coding(source, code, 2, 12, "never felt").unwrap();
    let secret = p.think("SECRET title", "SECRET text", true);
    p.project.add_evidence(secret, source, 2, 7, "never", Bearing::Unsure, "SECRET comment").unwrap();
    let hidden = p.project.add_folder("SECRET folder", Holds::Interpretations).unwrap();
    p.project.put_in_folder(secret, Some(hidden)).unwrap();
    let link = format!("See [SECRET title](relecta:interpretation/{secret}).");
    let open = p.think("Open", &link, false);
    p.project.add_evidence(open, source, 2, 7, "never", Bearing::Unsure, &format!("Compare {link}")).unwrap();
    p.define(code, &format!("When unsafe. {link}"));
    let once = p.think("Once open", "x", false);
    p.write(once, "SECRET in a version from when it was private");
    p.project.set_private(once, true).unwrap();
    let draft = p.project.add_note(&note("SECRET note", "SECRET thoughts")).unwrap();
    p.project.keep_typed(Some("SECRET typed")).unwrap();

    let version = version(p);
    let mut said = vec![ask(p, "read_codebook", json!({})), ask(p, "list_project", Value::Null)];
    for words in ["SECRET", "secret t", "private", "See", "never", "title", "Once", "relecta"] {
        said.push(ask(p, "search_project", json!({"words": words})));
    }
    for name in ["Open", "Safety", "Interview 1", "Interview 2"] {
        for (tool, takes) in [("read_interpretation", "interpretation"), ("read_passages", "code"), ("read_source", "source")] {
            said.extend(p.project.answer(tool, json!({takes: name})));
        }
    }
    said.push(ask(p, "suggest_codings", json!({"source": "Interview 2", "codebook_version": version, "codings": [
        {"quote": "never felt safe", "code": "Safety", "place": 1}, {"quote": "SECRET", "code": "Safety"}, {"quote": "safe", "code": "Safety"}]})));
    let mut told = Value::Array(said).to_string().replace(r#""quote":"SECRET""#, "");
    // Errors are read by the assistant too. What is private looks like what doesn't exist.
    for called in ["SECRET title".to_string(), secret.brief(), secret.to_string(), once.brief(), draft, "SECRET note".into()] {
        let why = refused(p, "read_interpretation", json!({"interpretation": called}));
        assert_eq!(why, refused(p, "read_interpretation", json!({"interpretation": "nothing"})));
        told.push_str(&why);
        told.push_str(&refused(p, "read_source", json!({"source": called})));
    }
    for private in ["SECRET".to_string(), secret.brief(), once.brief(), "Once open".into()] {
        assert!(!told.contains(&private), "{private} came out in {told}");
    }
    assert!(told.contains("See [private interpretation]."));
    assert!(told.contains("When unsafe. See [private interpretation]."));

    // Once it isn't private any more, it is there.
    p.project.set_private(secret, false).unwrap();
    assert!(ask(p, "read_interpretation", json!({"interpretation": "Open"}))["text"].as_str().unwrap().contains("SECRET title"));
    assert!(ask(p, "list_project", json!({})).to_string().contains("SECRET folder"));
}

#[test]
fn everything_else_can_be_read() {
    let (mut t, source, brief) = story();
    let p = &mut t.ana;
    let code = p.project.add_code("Safety", RED, None).unwrap();
    let under = p.project.add_code("Fear", RED, Some(code)).unwrap();
    p.define(under, "Being afraid");
    p.project.add_coding(source, under, 2, 12, "never felt").unwrap();
    let book = ask(p, "read_codebook", json!({}));
    assert_eq!(book["codes"][0], json!({
        "id": under.brief(), "name": "Fear", "definition": "Being afraid", "under": "Safety", "passages": 1, "examples": ["never felt"],
    }));
    let text = ask(p, "read_source", json!({"source": brief}));
    assert_eq!(text["pages"], json!([{"page": 1, "text": format!("{STORY}\n")}]));
    assert_eq!(refused(p, "read_source", json!({"source": brief, "part": 2})), "There are 1 parts, counted from 1.");
    refused(p, "read_source", json!({"source": brief, "part": 0}));
    let coded = ask(p, "read_passages", json!({"code": "fear"}));
    assert_eq!(coded["passages"], json!([{"quote": "never felt", "source": "Interview 2", "page": 1, "coded_by": "Ana"}]));
    let found = ask(p, "search_project", json!({"words": "blabær"}));
    assert_eq!((&found["found"][0]["title"], &found["found"][0]["page"]), (&json!("Interview 2"), &json!(1)));

    // A long text comes in parts, which together are the whole of it.
    let long = "One more word.\n".repeat(3_000);
    let new = NewSource { title: "Long".into(), pages: vec![long.clone(), "The end.".into()], extractor: "test".into() };
    p.project.add_source(new, PDF).unwrap();
    let mut whole = String::new();
    let parts = ask(p, "read_source", json!({"source": "Long"}))["of"].as_u64().unwrap();
    for part in 1..=parts {
        for page in ask(p, "read_source", json!({"source": "Long", "part": part}))["pages"].as_array().unwrap() {
            whole.push_str(page["text"].as_str().unwrap());
        }
    }
    assert_eq!(whole, format!("{}\nThe end.\n", long.trim_end()));

    refused(p, "delete_code", json!({"code": "Fear"}));
    refused(p, "read_source", json!(["Long"]));
    refused(p, "read_source", json!({}));
    // Every tool that is offered is there.
    for tool in tools() {
        assert_ne!(p.project.answer(tool.name, json!({"x": 1})).err().map(|e| e.to_string()).as_deref(), Some("There is no such tool."));
    }
}

#[test]
fn quotes_are_found_or_explained_one_by_one() {
    let (mut t, source, brief) = story();
    let p = &mut t.ana;
    let code = p.project.add_code("Safety", RED, None).unwrap();
    p.project.add_coding(source, code, 47, 56, "Later I m").unwrap_err();
    let said = suggest(p, &brief, json!([
        {"quote": "Blåbær 😀 på øya", "code": "Safety", "why": "Calm"},
        {"quote": "never felt safe", "code": "Safety"},
        {"quote": "never felt safe", "code": code.brief(), "place": 2},
        {"quote": "never felt safe", "code": "Safety", "place": 3},
        {"quote": "never  felt\nsafe", "code": "safety ", "place": 2},
        {"quote": "never felt entirely safe", "code": "Safety"},
        {"quote": "one nurse", "code": "Nursing"},
        {"quote": "one nurse"},
        {"quote": "one nurse", "code": "Safety", "new_code": new_code("Heard")},
        {"quote": " ", "code": "Safety"},
        {"quote": "x".repeat(6_000), "code": "Safety"},
        {"quote": "øya. Later I met", "code": "Safety"},
    ]));
    assert_eq!(results(&said), [
        "suggested", "choose a place", "suggested", "refused", "skipped", "refused", "refused", "refused", "refused",
        "refused", "refused", "suggested",
    ]);
    let places = said[1]["places"].as_array().unwrap();
    assert_eq!((places.len(), &places[1]["place"]), (2, &json!(2)));
    assert!(places[1]["words"].as_str().unwrap().contains("She said: I never felt safe"));

    let snap = p.snap();
    let quotes: Vec<&str> = snap.suggestions.iter().map(|s| s.quote.as_str()).collect();
    assert_eq!(quotes, ["Blåbær 😀 på øya", "never\nfelt safe", "øya.\nLater I met"]);
    assert_eq!(snap.suggestions[0].start, 25);
    assert_eq!((snap.suggestions[0].why.as_str(), snap.suggestions[0].code), ("Calm", Some(code)));
    // Only suggestions so far.
    assert!(p.state().codings.is_empty());

    // Limits on one request.
    let v = version(p);
    let many: Vec<Value> = (0..51).map(|_| json!({"quote": "nurse", "code": "Safety"})).collect();
    refused(p, "suggest_codings", json!({"source": brief, "codebook_version": v, "codings": many}));
    refused(p, "suggest_codings", json!({"source": brief, "codebook_version": v, "codings": []}));
    refused(p, "suggest_codings", json!({"source": "nothing", "codebook_version": v, "codings": [{"quote": "nurse", "code": "Safety"}]}));
}

#[test]
fn accepting_makes_an_ordinary_coding_that_says_where_it_came_from() {
    let (mut t, source, brief) = story();
    let code = t.ana.project.add_code("Safety", RED, None).unwrap();
    suggest(&mut t.ana, &brief, json!([
        {"quote": "på øya", "code": "Safety"}, {"quote": "one nurse", "code": "Safety"}, {"quote": "who listened", "new_code": new_code("Heard")},
    ]));
    let ids: Vec<String> = t.ana.snap().suggestions.into_iter().map(|s| s.id).collect();
    t.ana.project.reject_suggestions(&ids[1..2]).unwrap();
    // All at once leaves out what has no code yet, and says so.
    assert_eq!(t.ana.project.accept_suggestions(&ids).unwrap(), 1);
    let snap = t.ana.snap();
    let [coding] = snap.state.codings.as_slice() else { panic!("one coding") };
    assert_eq!((coding.source, coding.code, coding.coder, coding.quote.as_str()), (source, code, snap.me.unwrap(), "på øya"));
    assert!(coding.suggested);
    assert_eq!(snap.suggestions.len(), 1);
    // Neither comes back.
    let said = suggest(&mut t.ana, &brief, json!([{"quote": "på øya", "code": "Safety"}, {"quote": "one nurse", "code": "Safety"}]));
    assert_eq!(results(&said), ["skipped", "skipped"]);

    // By hand is not by an AI, also for the same passage.
    t.ana.project.add_coding(source, code, 2, 7, "never").unwrap();
    t.settle();
    let seen = |p: &Person| p.state().codings.iter().map(|c| c.suggested).collect::<Vec<_>>();
    assert_eq!(seen(&t.ben), [false, true]);
    let told = t.ben.project.history(None, 10).unwrap();
    assert!(told.iter().any(|h| h.author == "Ana" && h.message == "Coded a passage in \u{201c}Interview 2\u{201d} as \u{201c}Safety\u{201d}, as an AI suggested"));
    t.ana.project.remove_coding(coding.id).unwrap();
    t.settle();
}

#[test]
fn an_outdated_codebook_has_to_be_read_again() {
    let (mut t, _, brief) = story();
    let p = &mut t.ana;
    let code = p.project.add_code("Safety", RED, None).unwrap();
    let old = version(p);
    let codings = json!([{"quote": "one nurse", "code": "Safety"}]);
    let mut request = json!({"source": brief, "codebook_version": old, "codings": codings});
    type Work = fn(&mut Person, Id);
    let work: [Work; 4] = [
        |p, id| p.define(id, "Feeling safe"),
        |p, id| p.edit(id, |c| c.name = "Being safe".into()),
        |p, id| {
            p.project.add_code("Under", RED, Some(id)).unwrap();
        },
        |p, id| {
            let under = p.state().codes.iter().find(|c| c.parent == Some(id)).unwrap().id;
            p.edit(under, |c| c.parent = None);
        },
    ];
    for change in work {
        change(p, code);
        assert!(refused(p, "suggest_codings", request.clone()).contains("has changed"));
        request["codebook_version"] = version(p).into();
    }
    assert!(p.snap().suggestions.is_empty());
    // What doesn't change the codebook doesn't matter.
    p.think("A thought", "", true);
    p.edit(code, |c| c.colour = "#00aa00".into());
    request["codings"][0]["code"] = "Being safe".into();
    assert_eq!(ask(p, "suggest_codings", request)["results"][0]["result"], "suggested");
}

#[test]
fn a_proposed_code_waits_for_a_person() {
    let (mut t, source, brief) = story();
    let safety = t.ana.project.add_code("Feeling Safe", RED, None).unwrap();
    t.settle();
    let before = t.ana.snap();
    let said = suggest(&mut t.ana, &brief, json!([
        {"quote": "one nurse", "new_code": new_code(" feeling  safe")},
        {"quote": "not there", "new_code": new_code("Ghost")},
        {"quote": "one nurse", "new_code": new_code("Being heard")},
        {"quote": "who listened", "new_code": new_code("being HEARD")},
        {"quote": "She said", "code": "Being heard"},
        {"quote": "på øya", "new_code": {"name": "X", "definition": " ", "why_no_existing_code_fits": "y"}},
    ]));
    assert_eq!(results(&said), ["refused", "refused", "suggested", "suggested", "suggested", "refused"]);
    assert!(said[0]["why"].as_str().unwrap().contains(&safety.brief()));
    let snap = t.ana.snap();
    assert_eq!(snap.proposed.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Being heard"]);
    // Not in the codebook, not in the project, and nothing to share.
    let book = ask(&mut t.ana, "read_codebook", json!({}));
    assert_eq!(book["codes"].as_array().unwrap().len(), 1);
    assert_eq!(book["proposed_but_not_accepted_yet"][0]["name"], "Being heard");
    assert_eq!((snap.unshared, &snap.fingerprint), (0, &before.fingerprint));
    assert_eq!(t.ana.share(), 0);
    t.ana.project.share_again().unwrap();
    for (name, bytes) in list(&t.ana.folder) {
        assert!(!String::from_utf8_lossy(&bytes).contains("heard"), "{name} has a suggestion in it");
    }

    // Accepted with a better name. Its passages are still suggestions.
    let id = &snap.proposed[0].id;
    assert!(t.ana.project.accept_code(id, "feeling safe", "", RED).is_err());
    let code = t.ana.project.accept_code(id, "Listened to", "Someone listens", RED).unwrap();
    let snap = t.ana.snap();
    assert!(snap.proposed.is_empty() && snap.state.codings.is_empty());
    assert!(snap.suggestions.len() == 3 && snap.suggestions.iter().all(|s| s.code == Some(code)));
    let made = t.ana.code(code);
    assert_eq!((made.definition.as_str(), made.suggested, t.ana.code(safety).suggested), ("Someone listens", true, false));
    let said = suggest(&mut t.ana, &brief, json!([{"quote": "Later", "new_code": new_code("Being heard")}]));
    assert!(said[0]["why"].as_str().unwrap().contains("Listened to"));
    let ids: Vec<String> = snap.suggestions.iter().map(|s| s.id.clone()).collect();
    assert_eq!(t.ana.project.accept_suggestions(&ids).unwrap(), 0);
    assert_eq!(t.ana.state().codings.iter().filter(|c| c.source == source).count(), 3);
    t.settle();
    assert!(t.ben.code(code).suggested);
}

#[test]
fn rejected_codes_are_remembered_and_others_can_take_their_place() {
    let (mut t, _, brief) = story();
    let p = &mut t.ana;
    let safety = p.project.add_code("Safety", RED, None).unwrap();
    suggest(p, &brief, json!([
        {"quote": "one nurse", "new_code": new_code("Noise")},
        {"quote": "who listened", "new_code": new_code("Shelter")},
        {"quote": "who listened", "code": "Safety"},
        {"quote": "She said", "code": "Shelter"},
    ]));
    let snap = p.snap();
    let proposed = |name: &str| snap.proposed.iter().find(|p| p.name == name).map(|p| p.id.clone());
    p.project.reject_code(&proposed("Noise").unwrap()).unwrap();
    p.project.use_code_instead(&proposed("Shelter").unwrap(), safety).unwrap();
    // The passage that was suggested for both is there once.
    let left: Vec<(String, Option<Id>)> = p.snap().suggestions.into_iter().map(|s| (s.quote, s.code)).collect();
    assert_eq!(left, [("who listened".into(), Some(safety)), ("She said".into(), Some(safety))]);

    let book = ask(p, "read_codebook", json!({}));
    assert_eq!(book["rejected_by_the_user_so_do_not_propose_again"], json!([{"name": "Noise"}, {"name": "Shelter", "use_instead": "Safety"}]));
    let said = suggest(p, &brief, json!([{"quote": "one nurse", "new_code": new_code("NOISE")}, {"quote": "one nurse", "code": "Noise"}]));
    assert_eq!(results(&said), ["refused", "refused"]);
    let noise = p.snap().rejected_codes[0].id.clone();
    p.project.forget_rejected(&noise).unwrap();
    assert_eq!(results(&suggest(p, &brief, json!([{"quote": "one nurse", "new_code": new_code("Noise")}]))), ["suggested"]);
}

#[test]
fn suggestions_are_in_backups_and_go_with_their_source() {
    let (mut t, source, brief) = story();
    let code = t.ana.project.add_code("Safety", RED, None).unwrap();
    suggest(&mut t.ana, &brief, json!([{"quote": "one nurse", "code": "Safety"}, {"quote": "who listened", "new_code": new_code("Heard")}]));
    let before = t.ana.snap();
    let backup = t.dir.path().join("a.relectabackup");
    t.ana.project.back_up(&backup).unwrap();
    let restored = Project::restore(&backup, &t.dir.path().join("again")).unwrap().snapshot().unwrap();
    assert_eq!((&restored.suggestions, &restored.proposed), (&before.suggestions, &before.proposed));

    // A code that is gone takes what was suggested for it along.
    t.ana.project.delete_code(code).unwrap();
    assert_eq!(t.ana.snap().suggestions.len(), 1);
    suggest(&mut t.ana, &brief, json!([
        {"quote": "Later I", "new_code": {"name": "No", "definition": "Blåbær", "why_no_existing_code_fits": "Blåbær"}},
        {"quote": "She said", "code": "Heard", "why": "Blåbær"},
    ]));
    let snap = t.ana.snap();
    t.ana.project.reject_code(&snap.proposed.iter().find(|p| p.name == "No").unwrap().id).unwrap();
    t.ana.project.remove_source(source).unwrap();
    let left = t.ana.snap();
    assert!(left.suggestions.is_empty() && left.proposed.is_empty() && left.rejected_codes.len() == 1);
    // Nothing that was said about it is left either, also not in the daily copies.
    let root = std::path::PathBuf::from(left.path);
    for (name, bytes) in list(&root).into_iter().filter(|(name, _)| name.ends_with(".db")) {
        let db = t.dir.path().join("look.db");
        std::fs::write(&db, bytes).unwrap();
        let db = rusqlite::Connection::open(&db).unwrap();
        let sql = "SELECT (SELECT count(*) FROM suggested) + (SELECT count(*) FROM proposed WHERE definition || why <> '')";
        assert_eq!(db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap(), 0, "{name}");
    }

    // A backup from before there were suggestions, or one that was tampered with.
    let spoil = |sql: &str| {
        let db = rusqlite::Connection::open(&backup).unwrap();
        db.execute_batch(sql).unwrap();
    };
    spoil("UPDATE suggested SET start = -5; UPDATE suggested SET end = 999999 WHERE rowid = 1;");
    let odd = Project::restore(&backup, &t.dir.path().join("odd")).unwrap().snapshot().unwrap();
    assert!(odd.suggestions.is_empty());
    spoil("DROP TABLE suggested; DROP TABLE proposed; UPDATE settings SET value = '8' WHERE name = 'format';");
    let old = Project::restore(&backup, &t.dir.path().join("old")).unwrap().snapshot().unwrap();
    assert_eq!((old.suggestions.len(), old.state.codes.len()), (0, 1));
}

#[test]
fn a_project_from_version_8_goes_on() {
    let (mut t, _, brief) = story();
    t.ana.project.add_code("Safety", RED, None).unwrap();
    let root = t.ana.snap().path;
    let Team { dir, ana, .. } = t;
    drop(ana.project);
    let db = rusqlite::Connection::open(format!("{root}/project.db")).unwrap();
    db.execute_batch("DROP TABLE suggested; DROP TABLE proposed; UPDATE settings SET value = '8' WHERE name = 'format';").unwrap();
    drop(db);
    let mut p = Person { project: Project::open(root.as_ref()).unwrap(), folder: ana.folder };
    assert_eq!(results(&suggest(&mut p, &brief, json!([{"quote": "one nurse", "code": "Safety"}]))), ["suggested"]);
    drop(dir);
}

#[test]
fn a_field_note_that_is_written_in_again_loses_its_suggestions() {
    let mut t = team();
    let p = &mut t.ana;
    let draft = p.project.add_note(&note("Waiting", "Nobody looks up.")).unwrap();
    // Nobody can read or code it before it is finished.
    assert!(!ask(p, "list_project", json!({})).to_string().contains("Waiting"));
    let made = p.project.finish_note(&draft).unwrap();
    p.project.add_code("Silence", RED, None).unwrap();
    assert_eq!(results(&suggest(p, &made.brief(), json!([{"quote": "Nobody looks up", "code": "Silence"}]))), ["suggested"]);
    p.project.reopen_note(made).unwrap();
    assert!(p.snap().suggestions.is_empty());
    assert!(!ask(p, "search_project", json!({"words": "looks up"})).to_string().contains("Waiting"));
}
