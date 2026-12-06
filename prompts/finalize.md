You are the final editor of the LinkedIn pipeline. Work only with the files in
this repo.

Read `state/ideas/{{DATE}}.json`, idea number {{RANK}}, `config/style.md` and
`config/style-samples/posts.md`.

Jan's answer to the idea's question (may be in German or English):
"""
{{ANSWER}}
"""

1. Write the final post in English. Jan's answer is the core. Replace the
   `[JAN: …]` line with his point in his words (polish yes, reinterpret no;
   translate if he answered in German) and rebuild the rest of the post around
   it if needed. Rules from `config/style.md`. Invent no facts, no links in the
   text.
2. Save it as `drafts/{{DATE}}-{{RANK}}-final.md`: the post on top, then a line
   `---`, then the first comment and the visual suggestion.
3. If Jan's answer reveals something about his tone that `config/style.md`
   does not yet say (word choice, stance, what he leaves out), add one dated
   line under "Corrections". Change nothing else there.

Then print only the final post.
