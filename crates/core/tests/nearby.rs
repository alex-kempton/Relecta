//! One person with two devices: a computer with the shared folder, and an iPad without.

mod common;

use std::fs;

use common::*;
use relecta_core::*;
use rusqlite::Connection;

/// What `relecta-nearby` does, without the connection. Returns how many rounds it took.
fn meet(a: &mut Project, b: &mut Project) -> usize {
    for round in 0..9 {
        let (la, lb) = (a.listing().unwrap(), b.listing().unwrap());
        if la.stamp.agrees(&lb.stamp) && !la.stamp.wants && !lb.stamp.wants {
            a.note_synced(&lb.stamp).unwrap();
            b.note_synced(&la.stamp).unwrap();
            assert_eq!(a.snapshot().unwrap().fingerprint, b.snapshot().unwrap().fingerprint);
            assert!(a.snapshot().unwrap().nearby.unwrap().all && b.snapshot().unwrap().nearby.unwrap().all);
            return round;
        }
        let groups = a.outline().unwrap().differing(&b.outline().unwrap());
        let (pa, pb) = (a.part(&groups).unwrap(), b.part(&groups).unwrap());
        let (from_b, _) = b.answer_part(&groups, &pa).unwrap();
        let (from_a, _) = a.answer_part(&groups, &pb).unwrap();
        a.take_pack(from_b).unwrap();
        b.take_pack(from_a).unwrap();
        for id in b.files_among(&a.missing_files().unwrap()).unwrap() {
            a.take_file(b.file(id).unwrap().unwrap()).unwrap();
        }
        for id in a.files_among(&b.missing_files().unwrap()).unwrap() {
            b.take_file(a.file(id).unwrap().unwrap()).unwrap();
        }
    }
    panic!("they never agree");
}

/// Ana's iPad, with a copy of the project from her computer.
fn ipad(t: &mut Team) -> Project {
    let there = t.ana.project.listing().unwrap();
    let mut ipad = Project::begin(&t.dir.path().join("iPad"), there.id, there.me).unwrap();
    assert!(!ipad.has_begun().unwrap());
    meet(&mut ipad, &mut t.ana.project);
    assert!(ipad.has_begun().unwrap());
    ipad
}

fn reopen(p: Project) -> Project {
    let path = p.snapshot().unwrap().path;
    drop(p);
    Project::open(path.as_ref()).unwrap()
}

fn holds(root: &std::path::Path, words: &str) -> bool {
    list(root).values().any(|bytes| bytes.windows(words.len()).any(|w| w == words.as_bytes()))
}

#[test]
fn work_goes_both_ways_and_on_to_colleagues() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let s = ipad.snapshot().unwrap();
    assert_eq!((s.me, s.unshared, s.folder.is_none()), (t.ana.snap().me, 0, true));
    assert_eq!(ipad.source_pdf(t.source).unwrap(), PDF);

    let trust = ipad.add_code("Trust", RED, None).unwrap();
    ipad.add_coding(t.source, trust, 0, 12, "I never felt").unwrap();
    let read = ipad.add_source(page("On the train", "Someone said it was late."), b"%PDF-1.4 train").unwrap();
    assert!(!ipad.snapshot().unwrap().nearby.unwrap().all);
    let fear = t.ana.project.add_code("Fear", RED, None).unwrap();
    assert_eq!(meet(&mut ipad, &mut t.ana.project), 1);
    assert_eq!(meet(&mut ipad, &mut t.ana.project), 0);
    assert_eq!(t.ana.project.source_pdf(read).unwrap(), b"%PDF-1.4 train");
    assert!(ipad.state().codes.iter().any(|c| c.id == fear));
    // Nothing has gone to colleagues until Ana shares.
    assert_eq!((t.ana.snap().unshared, ipad.snapshot().unwrap().unshared), (4, 4));
    t.settle();
    assert_eq!(t.ben.state().codings[0].coder, t.ana.snap().me.unwrap());
    assert_eq!(t.ben.project.source_pdf(read).unwrap(), b"%PDF-1.4 train");
    // The iPad then knows that it can't be taken back any more.
    assert_eq!(ipad.snapshot().unwrap().unsent, [read]);
    meet(&mut t.ana.project, &mut ipad);
    let s = ipad.snapshot().unwrap();
    assert_eq!((s.unshared, s.unsent.len()), (0, 0));
    assert!(ipad.remove_source(read).is_err());

    // And what a colleague shares comes along.
    t.ben.define(trust, "Faith in others");
    t.settle();
    meet(&mut t.ana.project, &mut ipad);
    assert_eq!(ipad.state().codes.iter().find(|c| c.id == trust).unwrap().definition, "Faith in others");
    let same = ipad.snapshot().unwrap().fingerprint;
    assert_eq!(reopen(ipad).snapshot().unwrap().fingerprint, same);
}

#[test]
fn what_was_removed_before_sharing_goes_everywhere() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let named = t.ana.project.add_source(page("Interview 2", "My name is Xanthippe."), b"%PDF-1.4 Xanthippe").unwrap();
    let code = ipad.add_code("Name", RED, None).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    // The iPad goes on working in it while the computer removes it.
    ipad.add_coding(named, code, 11, 20, "Xanthippe").unwrap();
    let why = ipad.add_interpretation("first", "Names", "", true, None).unwrap();
    ipad.add_evidence(why, named, 11, 20, "Xanthippe", Bearing::Unsure, "").unwrap();
    t.ana.project.remove_source(named).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    let s = ipad.snapshot().unwrap();
    assert_eq!((s.state.sources.len(), s.state.codings.len(), s.state.evidence.len()), (1, 0, 0));
    assert_eq!(s.state.interpretations.len(), 1);
    ipad = reopen(ipad);
    assert!(!holds(&t.dir.path().join("iPad"), "Xanthippe") && !holds(&t.dir.path().join("Ana"), "Xanthippe"));
    // It doesn't come back, from either side.
    meet(&mut t.ana.project, &mut ipad);
    t.settle();
    assert_eq!(t.ben.state().sources.len(), 1);
    assert!(!holds(&t.ben.folder, "Xanthippe"));
}

#[test]
fn what_colleagues_have_cant_be_taken_back_elsewhere() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let source = t.ana.project.add_source(page("Interview 2", "It was fine."), b"%PDF-1.4 two").unwrap();
    meet(&mut ipad, &mut t.ana.project);
    t.settle();
    // The iPad couldn't know yet that it was shared.
    ipad.remove_source(source).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(ipad.source_pdf(source).unwrap(), b"%PDF-1.4 two");
    assert!(ipad.remove_source(source).is_err());
}

#[test]
fn private_and_unfinished_texts_stay_where_they_are() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let secret = t.ana.think("Quagga", "Only for me", true);
    t.ana.project.add_evidence(secret, t.source, 0, 7, "I never", Bearing::Unsure, "Quagga too").unwrap();
    t.ana.project.add_note(&note("Quagga day", "Quagga")).unwrap();
    t.ana.project.keep_typed(Some("Quagga")).unwrap();
    ipad.add_note(&note("Okapi", "Okapi")).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    ipad = reopen(ipad);
    assert!(!holds(&t.dir.path().join("iPad"), "Quagga"));
    assert!(!holds(&t.dir.path().join("Ana"), "Okapi"));

    // One that is made private later leaves the other device.
    let idea = t.ana.think("Zorilla", "Not sure about this", false);
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(ipad.state().interpretations.len(), 1);
    t.ana.project.set_private(idea, true).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    ipad = reopen(ipad);
    assert!(ipad.state().interpretations.is_empty());
    assert!(!holds(&t.dir.path().join("iPad"), "Zorilla"));
    assert_eq!(t.ana.idea(idea).title, "Zorilla");
    // And comes along once it isn't.
    t.ana.project.set_private(idea, false).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(ipad.state().interpretations[0].title, "Zorilla");
}

#[test]
fn made_private_here_and_continued_there() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let idea = t.ana.think("Trust", "One", false);
    meet(&mut ipad, &mut t.ana.project);
    let mut on_ipad = Person { project: ipad, folder: t.dir.path().into() };
    on_ipad.write(idea, "One\n\nFrom the iPad");
    t.ana.project.set_private(idea, true).unwrap();
    t.ana.write(idea, "One\n\nWritten in private");
    meet(&mut on_ipad.project, &mut t.ana.project);
    // Nothing is lost: the shared one is as on the iPad, and the private one goes on by itself.
    let texts = |p: &Person| p.state().interpretations.iter().map(|i| i.text.trim_end().to_string()).collect::<Vec<_>>();
    assert_eq!(texts(&on_ipad), ["One\n\nFrom the iPad"]);
    let mut all = texts(&t.ana);
    all.sort();
    assert_eq!(all, ["One\n\nFrom the iPad", "One\n\nWritten in private"]);
    assert_eq!(t.ana.snap().private.len(), 1);
}

#[test]
fn writing_goes_on_from_one_device_to_the_other() {
    let mut t = team();
    let mut ipad = Person { project: ipad(&mut t), folder: t.dir.path().into() };
    let idea = t.ana.think("Trust", "", false);
    t.ana.write(idea, "One");
    meet(&mut ipad.project, &mut t.ana.project);
    // Saved while typing: the change before is replaced, on both.
    let before = ipad.idea(idea);
    t.ana.write(idea, "One\n\nTwo");
    meet(&mut ipad.project, &mut t.ana.project);
    assert_eq!(ipad.idea(idea).text.trim_end(), "One\n\nTwo");
    assert_eq!(ipad.project.history(Some(idea), 9).unwrap().len(), 2);
    ipad.write(idea, "One\n\nTwo\n\nThree");
    meet(&mut ipad.project, &mut t.ana.project);
    assert_eq!(t.ana.idea(idea).text.trim_end(), "One\n\nTwo\n\nThree");
    assert!(t.ana.state().decisions.is_empty());

    // Someone was still typing in what was there before. That can be saved, and loses nothing.
    ipad.write_from(&before, "One\n\nElsewhere");
    let d = &ipad.state().decisions;
    let versions: Vec<_> = d[0].versions.iter().map(|v| v.value.as_str().unwrap().trim_end()).collect();
    assert!(versions.contains(&"One\n\nElsewhere") && versions.contains(&"One\n\nTwo\n\nThree"));
    meet(&mut ipad.project, &mut t.ana.project);
    t.settle();
    assert_eq!(t.ben.state().decisions.len(), 1);
}

#[test]
fn both_write_without_seeing_each_other() {
    let mut t = team();
    let mut ipad = Person { project: ipad(&mut t), folder: t.dir.path().into() };
    let idea = t.ana.think("Trust", "Start\n\nMiddle\n\nEnd", false);
    t.ana.write(idea, "Start\n\nMiddle\n\nEnd.");
    meet(&mut ipad.project, &mut t.ana.project);
    ipad.write(idea, "Start on iPad\n\nMiddle\n\nEnd.");
    // This replaces a change that the iPad has just built on.
    t.ana.write(idea, "Start\n\nMiddle\n\nEnd, on the computer.");
    meet(&mut ipad.project, &mut t.ana.project);
    let (here, there) = (t.ana.state(), ipad.state());
    assert_eq!(here.interpretations, there.interpretations);
    assert_eq!(here.decisions.len(), there.decisions.len());
    let shown = serde_json::to_string(here).unwrap();
    assert!(shown.contains("Start on iPad") && shown.contains("End, on the computer."), "{shown}");
}

#[test]
fn deleted_here_and_used_there() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let code = t.ana.project.add_code("Trust", RED, None).unwrap();
    let idea = t.ana.think("Gone", "", false);
    meet(&mut ipad, &mut t.ana.project);
    ipad.add_coding(t.source, code, 0, 7, "I never").unwrap();
    t.ana.project.delete_code(code).unwrap();
    t.ana.project.delete_interpretation(idea).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(t.ana.state().codings.len(), 1);
    assert_eq!(t.ana.code(code).name, "Trust");
    assert!(ipad.state().interpretations.is_empty());
}

#[test]
fn a_field_note_is_reopened_after_the_ipad_has_it() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let draft = t.ana.project.add_note(&note("First visit", "Quiet.")).unwrap();
    let source = t.ana.project.finish_note(&draft).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(ipad.state().sources.len(), 2);
    t.ana.project.reopen_note(source).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!((ipad.state().sources.len(), t.ana.snap().drafts.len()), (1, 1));
    // Once shared with colleagues, that is over on both.
    let source = t.ana.project.finish_note(&draft).unwrap();
    t.settle();
    meet(&mut ipad, &mut t.ana.project);
    assert!(t.ana.project.reopen_note(source).is_err());
}

#[test]
fn a_copy_put_back_to_an_earlier_state_catches_up() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let early = t.ana.project.add_code("Early", RED, None).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    let backup = t.dir.path().join("backup.relectabackup");
    ipad.back_up(&backup).unwrap();
    t.ana.project.delete_code(early).unwrap();
    let late = t.ana.project.add_code("Late", RED, None).unwrap();
    meet(&mut ipad, &mut t.ana.project);
    drop(ipad);
    let mut restored = Project::restore(&backup, &t.dir.path().join("restored")).unwrap();
    meet(&mut restored, &mut t.ana.project);
    assert_eq!(restored.state().codes.iter().map(|c| c.id).collect::<Vec<_>>(), [late]);
}

#[test]
fn a_project_without_a_shared_folder_works_too() {
    let dir = tempfile::TempDir::new().unwrap();
    let mut one = Project::create(&dir.path().join("one"), "Alone", "Ana").unwrap();
    let l = one.listing().unwrap();
    let mut two = Project::begin(&dir.path().join("two"), l.id, l.me).unwrap();
    meet(&mut two, &mut one);
    let code = two.add_code("Trust", RED, None).unwrap();
    meet(&mut two, &mut one);
    // Taken back on the other device than where it was made.
    one.delete_code(code).unwrap();
    meet(&mut two, &mut one);
    assert!(two.state().codes.is_empty() && one.state().codes.is_empty());
    let closed = Project::listing_of(&dir.path().join("two")).unwrap();
    assert_eq!(closed, two.listing().unwrap());
    assert!(Project::glance(&dir.path().join("two")).unwrap().nearby.unwrap().all);
}

#[test]
fn a_missing_pdf_doesnt_hold_up_the_rest() {
    let mut t = team();
    fs::remove_dir_all(t.dir.path().join("Ana/pdfs")).unwrap();
    let there = t.ana.project.listing().unwrap();
    assert!(there.stamp.wants);
    let mut ipad = Project::begin(&t.dir.path().join("iPad"), there.id, there.me).unwrap();
    let groups = ipad.outline().unwrap().differing(&t.ana.project.outline().unwrap());
    let (pack, _) = t.ana.project.answer_part(&groups, &ipad.part(&groups).unwrap()).unwrap();
    ipad.take_pack(pack).unwrap();
    assert_eq!(ipad.source_text(t.source).unwrap(), format!("{TEXT}\n"));
    assert_eq!(ipad.missing_files().unwrap().len(), 1);
    assert!(Project::listing_of(&t.dir.path().join("iPad")).unwrap().stamp.wants);
    // Something else in its place isn't taken.
    assert!(!ipad.take_file(b"%PDF-1.4 other".to_vec()).unwrap());
    assert!(ipad.take_file(PDF.to_vec()).unwrap());
    assert!(!Project::listing_of(&t.dir.path().join("iPad")).unwrap().stamp.wants);
    // And the computer gets it back from the iPad.
    meet(&mut ipad, &mut t.ana.project);
    assert_eq!(t.ana.project.source_pdf(t.source).unwrap(), PDF);
}

#[test]
fn what_the_other_sends_is_checked() {
    let mut t = team();
    let mut ipad = ipad(&mut t);
    let before = ipad.snapshot().unwrap().fingerprint;
    let pack = |line: &str| -> Pack {
        serde_json::from_value(serde_json::json!({ "folder": true, "lines": [[line, false]], "texts": ["stray"] })).unwrap()
    };
    assert!(ipad.take_pack(pack(r#"{"change":"explode"}"#)).is_err());
    // Understood, but not possible: it is kept aside, as from a colleague.
    let bad = format!(
        r##"{{"change":"add-code","name":"Trust","definition":"","colour":"red","parent":null,"by":"{}","on":"0123456789abcdef","at":"2027-01-08T09:15:02.123456Z"}}"##,
        ipad.snapshot().unwrap().me.unwrap()
    );
    ipad.take_pack(pack(&bad)).unwrap();
    assert_eq!(ipad.snapshot().unwrap().fingerprint, before);
    let db = Connection::open(t.dir.path().join("iPad/project.db")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM texts WHERE body = 'stray'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

/// Run with `--nocapture` and `--release` to see how long things take.
#[test]
fn large_projects_compare_too() {
    let mut t = team();
    let long = t.ana.project.add_source(page("Long", &"word ".repeat(12_000)), b"%PDF-1.4 long").unwrap();
    let code = t.ana.project.add_code("Trust", RED, None).unwrap();
    t.ana.project.add_many_codings_for_tests(long, &[code], if cfg!(debug_assertions) { 5_000 } else { 50_000 }).unwrap();
    let start = std::time::Instant::now();
    let mut ipad = ipad(&mut t);
    println!("first copy: {:?}", start.elapsed());
    ipad.add_code("One more", RED, None).unwrap();
    let start = std::time::Instant::now();
    meet(&mut ipad, &mut t.ana.project);
    println!("one change: {:?}", start.elapsed());
    let start = std::time::Instant::now();
    ipad.listing().unwrap();
    println!("nothing new: {:?}", start.elapsed());
}

#[test]
fn news_from_colleagues_is_new_on_the_ipad_too() {
    let mut t = team();
    let count = |p: &Project| p.snapshot().unwrap().news.people.iter().map(|n| n.items.len()).sum::<usize>();
    t.ben.project.add_code("Before", RED, None).unwrap();
    t.settle();
    assert_eq!(count(&t.ana.project), 1);
    // All of it is there from the start.
    let mut ipad = ipad(&mut t);
    assert!(ipad.snapshot().unwrap().news.people.is_empty());

    let code = t.ben.project.add_code("Trust", RED, None).unwrap();
    t.ana.project.add_code("Mine", RED, None).unwrap();
    t.settle();
    meet(&mut ipad, &mut t.ana.project);
    let news = ipad.snapshot().unwrap().news;
    assert_eq!((news.people.len(), news.people[0].name.as_str(), news.people[0].items.len()), (1, "Ben", 1));
    assert_eq!(news.people[0].items[0].id, code);

    // Each device remembers for itself what was looked at there, and they still agree.
    let mut ipad = reopen(ipad);
    ipad.see(code).unwrap();
    assert_eq!((count(&ipad), count(&t.ana.project)), (0, 2));
    assert_eq!(meet(&mut ipad, &mut t.ana.project), 0);
}
