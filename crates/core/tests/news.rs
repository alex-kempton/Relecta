//! What colleagues did is pointed out until it was looked at.

mod common;

use common::*;
use relecta_core::*;

/// In the order in which it is shown: who, and for each thing its name and what was done.
fn news(p: &Person) -> Vec<String> {
    let people = p.snap().news.people;
    people
        .iter()
        .flat_map(|n| {
            let said = n.messages.iter().map(move |m| format!("{}: \u{201c}{m}\u{201d}", n.name));
            let joined = n.joined.then(|| format!("{}: joined", n.name));
            let items = n.items.iter().map(move |i| format!("{}: {}, {}", n.name, i.name, i.what));
            joined.into_iter().chain(said).chain(items)
        })
        .collect()
}

/// A team in which everyone has looked at everything.
fn calm() -> Team {
    let mut t = team();
    for p in t.all() {
        p.project.see_all().unwrap();
        assert!(news(p).is_empty());
    }
    t
}

fn send(t: &mut Team, who: fn(&mut Team) -> &mut Person, note: &str) {
    who(t).project.share(note).unwrap();
    t.settle();
}

#[test]
fn nothing_is_new_in_a_project_one_just_joined() {
    let mut t = calm();
    t.ana.project.add_code("Trust", RED, None).unwrap();
    t.ana.project.share("All mine").unwrap();
    let dir = t.dir.path().join("later");
    std::fs::create_dir(&dir).unwrap();
    let mut dee = person(&dir, &t.ana.folder, "Dee", None);
    assert!(news(&dee).is_empty());
    dee.receive();
    assert!(news(&dee).is_empty());

    // The others do hear of Dee.
    dee.share();
    copy(&dee.folder, &t.ana.folder);
    t.ana.receive();
    assert_eq!(news(&t.ana), ["Dee: joined"]);
    t.ana.project.read_news().unwrap();
    assert!(news(&t.ana).is_empty());
}

#[test]
fn says_what_was_worked_on_but_not_how() {
    let mut t = calm();
    let code = t.ana.project.add_code("Secret name", RED, None).unwrap();
    let idea = t.ana.think("On trust", "a private thought", false);
    t.settle();
    assert_eq!(news(&t.ben), ["Ana: On trust, added", "Ana: Secret name, added"]);
    t.ben.project.see_all().unwrap();

    t.ana.project.add_coding(t.source, code, 2, 17, "never felt safe").unwrap();
    let first = t.ana.project.add_coding(t.source, code, 0, 7, "I never").unwrap();
    t.ana.project.add_evidence(idea, t.source, 0, 7, "I never", Bearing::Unsure, "because").unwrap();
    t.ana.rethink(idea, |i| (i.title, i.text) = ("On fear".into(), "another thought".into())).unwrap();
    t.ana.define(code, "a definition");
    send(&mut t, |t| &mut t.ana, "First round");
    assert_eq!(
        news(&t.ben),
        [
            "Ana: \u{201c}First round\u{201d}",
            "Ana: Interview 1, 2 passages coded",
            "Ana: On fear, title and text changed, 1 passage linked",
            "Ana: Secret name, definition changed",
        ]
    );
    let told = t.ben.snap().news;
    assert_eq!(told.people[0].items[0].start, Some(0));
    assert_eq!(told.passages.len(), 3);
    assert!(told.passages.contains(&first));
    let source = serde_json::to_string(&told.people[0].items[0]).unwrap();
    assert!(!source.contains("Secret") && !source.contains("never"));
    // Nothing of one's own is.
    assert!(news(&t.ana).is_empty());
}

#[test]
fn what_was_opened_is_seen_and_stays_so() {
    let mut t = calm();
    let code = t.ana.project.add_code("Trust", RED, None).unwrap();
    t.ana.project.add_coding(t.source, code, 0, 7, "I never").unwrap();
    send(&mut t, |t| &mut t.ana, "Look");
    t.cy.think("Cy's idea", "", false);
    t.settle();
    assert_eq!(news(&t.ben).len(), 4);

    t.ben.project.see(t.source).unwrap();
    assert!(t.ben.snap().news.passages.is_empty());
    let left = ["Cy: Cy's idea, added", "Ana: \u{201c}Look\u{201d}", "Ana: Trust, added"];
    assert_eq!(news(&t.ben), left);
    // Also after closing the project, and for everyone separately.
    let path = t.ben.snap().path;
    let Team { ben, mut ana, cy, .. } = t;
    let Person { project, folder } = ben;
    drop(project);
    let mut ben = Person { project: Project::open(path.as_ref()).unwrap(), folder };
    assert_eq!(news(&ben), left);
    assert_eq!(news(&cy).len(), 3);

    // The message was read, and goes with the last of what it came with.
    ben.project.read_news().unwrap();
    assert_eq!(news(&ben), left);
    ben.project.see(code).unwrap();
    assert_eq!(news(&ben), ["Cy: Cy's idea, added"]);

    // A message that wasn't read stays, even if all else was opened.
    ana.project.add_code("Fear", RED, None).unwrap();
    ana.project.share("Unread").unwrap();
    copy(&ana.folder, &ben.folder);
    ben.receive();
    let fear = ben.state().codes.iter().find(|c| c.name == "Fear").unwrap().id;
    ben.project.see(fear).unwrap();
    assert_eq!(news(&ben)[0], "Ana: \u{201c}Unread\u{201d}");
    ben.project.read_news().unwrap();
    assert_eq!(news(&ben), ["Cy: Cy's idea, added"]);

    // Looking is nobody else's business.
    assert_eq!(ben.snap().unshared, 0);
}

#[test]
fn what_was_deleted_is_mentioned_once() {
    let mut t = calm();
    let code = t.ana.project.add_code("Trust", RED, None).unwrap();
    let other = t.ana.project.add_code("Fear", RED, None).unwrap();
    let coding = t.ana.project.add_coding(t.source, other, 0, 7, "I never").unwrap();
    t.settle();
    t.ben.project.see_all().unwrap();

    t.ana.project.delete_code(code).unwrap();
    t.ana.project.remove_coding(coding).unwrap();
    t.settle();
    assert_eq!(news(&t.ben), ["Ana: Interview 1, 1 passage no longer coded", "Ana: Trust, deleted"]);
    assert!(t.ben.snap().news.people[0].items[1].gone);
    // Cy never saw what it is about.
    assert_eq!(news(&t.cy), ["Ana: Fear, added"]);

    t.ben.project.see(t.source).unwrap();
    assert_eq!(news(&t.ben), ["Ana: Trust, deleted"]);
    t.ben.project.read_news().unwrap();
    assert!(news(&t.ben).is_empty());
}

#[test]
fn folders_are_no_news() {
    let mut t = calm();
    let folder = t.ana.project.add_folder("Clinic", Holds::Sources).unwrap();
    t.ana.project.put_in_folder(t.source, Some(folder)).unwrap();
    t.settle();
    assert!(news(&t.ben).is_empty());
}

#[test]
fn ones_own_work_from_another_computer_is_not_new() {
    let mut t = calm();
    let me = t.ana.snap().me;
    let dir = t.dir.path().join("laptop");
    std::fs::create_dir(&dir).unwrap();
    let mut laptop = person(&dir, &t.ana.folder, "Ana", me);
    laptop.project.add_code("Trust", RED, None).unwrap();
    laptop.share();
    copy(&laptop.folder, &t.ana.folder);
    t.ana.receive();
    assert_eq!(t.ana.state().codes.len(), 1);
    assert!(news(&t.ana).is_empty());
}
