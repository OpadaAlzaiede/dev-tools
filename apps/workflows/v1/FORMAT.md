# Workflow file format (draft)

A workflow is one Markdown file. The file is the source of truth: the editor reads and writes it, export / import copy it, and an agent (through the MCP) reads it as it is. Nothing in it is tied to one agent or vendor. Full example: [examples/start-task.md](examples/start-task.md).

## Shape of a file

```markdown
---
template: workflow            # always first: marks the file as a workflow
workflow: start-task          # id, also the file name (start-task.md)
title: Start task
description: One sentence.
strictness: strict            # default for every box: strict | guide
updated: 2026-11-29T00:00:00Z
---

# Start task {#start-task}     ← the workflow itself is the root box

(instructions, then the root box's fields)

## Setup `group` {#setup}      ← level-1 box
### Branch `gate` {#branch}    ← level-2 box inside Setup
#### …                         ← level 3, down to ###### (level 5)

<!-- workflow-layout { … } --> ← editor-only data, at the end
```

## Boxes

Every heading is a box. Its **depth** is its heading level: a `###` box is inside the `##` box above it.

```
### <title> `<type>` {#<id>}
> key: value · key: value

<instructions: free Markdown>

**<Field>**
- …
```

| Part | Rule |
|---|---|
| title | Free text. |
| type | `action` (default, may be left out; older files may say `step`, read as `action`), `read`, `output`, `group`, `gate`, `question`, `decision`, `ref`. A `read` only reads (files, docs) and changes nothing; an `output` tells you something and goes on; a `group` holds other boxes; a `question` stops the run and asks you; a `decision` is the agent picking one outcome on its own, without stopping. |
| id | kebab-case, unique in the file. Links and runs use it. Left out → made from the title. |
| meta line | One `>` line right under the heading, `key: value` pairs split by `·`. Left out → defaults. Written in the order of the meta keys table. |
| instructions | The Markdown between the meta line and the first field. |

Deeper than 5 levels: put the inner part in its own workflow and use a `ref` box.

## Meta keys

| Key | On | Values | Default |
|---|---|---|---|
| `agent` | any | with a team: an agent's id (`main`, `explorer`, …); without one: `main` or `subagent <type>` (free text) | inherited, root = `main` |
| `model` | any | free text: any model name the agent running the workflow understands | inherited |
| `effort` | any | `low`, `medium`, `high`, `max` | inherited |
| `strictness` | any | `strict` (the MCP blocks skipping it), `guide` (tracked only) | inherited, root = front matter |
| `check` | `gate` | any of `auto`, `subagent`, `human`, comma separated; empty = no check | none |
| `mode` | `group` | `sequence` (children in order), `parallel` (children at the same time) | `sequence` |
| `repeat` | `group` | `for each #<box-id>.<output>`: one pass per item of that output | none |
| `option` | a box inside a `question` or `decision` | the option label this branch runs for | none |
| `use` | `ref` | `<workflow-id>` or `<workflow-id>#<box-id>` | required |
| `skippable` | `question` | `yes`, `no`: you may skip it and the run goes on | `no` |
| `multiple` | `question` | `yes`, `no`: several options can be picked | `no` |
| `role` | `agent` | `main` (exactly one in the team) or `subagent` | `subagent` |
| `can` | `agent` | any of `read`, `write`, `run`, comma separated | none set |
| `parallel` | main `agent` | how many subagents may run at the same time | no limit |
| `verify` | main `agent` | `yes`: check each subagent's result against the box's *Done when* | `no` |
| `other` | `question` | `yes`, `no`: an answer that is not in the options is allowed | `no` |

Strictness set on a box is its default; a run can change it when it starts.

## Fields

Bold labels, each followed by a list. All optional. Read in any order; the editor writes them in the order of this table.

| Field | Items | Inherited by inner boxes |
|---|---|---|
| **Options** | `- [x] Label — description` (`question` and `decision` only): the choices; `[x]` marks the recommended one (on a decision: the usual outcome), `[ ]` the others. No options on a question: a free text answer. | no |
| **Sources** | `` - file: `path` `` (also `folder`, `doc`, `url`, `skill`) (`read` only): what it reads. | no |
| **Rules** | `- [R1] text`: strict rules. The id is unique in the file. | yes |
| **Cancel rules** | `- R1 reason`: turns an inherited rule off for this box and its inner boxes. | yes |
| **Notes** | `- text`: soft notes, extra context. | no |
| **Done when** | `- text`: the box's Definition of Done. | no |
| **Inputs** | `` - `name` text ``: what the box needs. | no |
| **Outputs** | `` - `name` text ``: what it hands on. Others refer to it as `#box-id.name`. | no |
| **References** | `` - skill: `name` `` or `` - file: `path` ``. | no |
| **Go to** | `- #box-id when <condition>`: a conditional arrow. | no |
| **Tools** | `` - skill: `name` `` (also `mcp`, `command`, `tool`) (`agent` only): what it may use. | no |
| **Delegation** | `- text` (main `agent` only): how it hands out work. | no |
| **Hand-off** | `- text` (`agent` only): what a subagent sends back; on the main agent, what every subagent sends. | no |

## Arrows

| Arrow | Written as |
|---|---|
| Sequence | Implicit: boxes follow each other in file order inside their group. |
| Parallel | `mode: parallel` on the group. |
| Loop | `repeat: for each #box.output` on the group. |
| Conditional | **Go to** on the box the arrow leaves. |

## The team

A workflow can have one **team**: a `team` box right under the workflow, holding `agent` boxes. Exactly one agent is the **main agent** (`role: main`): it runs the workflow, talks to the user (only it runs questions and gates you approve), hands boxes to the subagents and checks their work. Every other agent is a **subagent**. The team is not part of the flow: the flowchart never draws it.

```markdown
## Team `team` {#team}

### Main agent `agent` {#main}
> model: opus · effort: high · role: main · can: read, write, run · parallel: 3 · verify: yes

Runs the workflow box by box and talks to the user. (Its prompt, in Markdown.)

**Delegation**
- Give every read box to #explorer

**Hand-off**
- A short summary, the files changed, anything left open

### Explorer `agent` {#explorer}
> model: haiku · effort: low · role: subagent · can: read

**Tools**
- skill: `draw-erd`
```

A box names its agent by id (`> agent: explorer`); the agent's model and effort are the box's defaults, and the box can override them. Checks: an agent that is not on the team, a question or a gate you approve given to a subagent, an action box run by an agent that may not write, an automatic gate run by an agent that may not run commands.

## Reads

A `read` box only reads: files, folders, docs, URLs or skills. It never changes a file or runs a command that writes; with `strictness: strict` the runner can enforce that. What it finds is its output `#<box-id>.notes`, so later boxes use it instead of reading again.

```markdown
### Read the rules `read` {#read-rules}
> agent: subagent explorer · strictness: guide

Note the rules that apply to this task.

**Sources**
- file: `AGENTS.md`
- folder: `app/Services`
```

## Outputs to you

An `output` box only tells you something: the main agent writes it in the chat and the run goes on, with no stop, no question and no file change. Its instructions say what to explain. Use it to keep you informed at the right moments, e.g. what a step contains before it starts, or what a review found.

```markdown
### What this step contains `output` {#explain-step}

Before the step starts, explain in a few lines: its goal, the files and folders it touches, whether it has a migration, and how it will be tested.
```

Only the main agent talks to you, so an `output` box is never given to a subagent.

## Questions

A `question` box stops the run and asks you. Its title is the question, its instructions add context, and the answer is its output `#<box-id>.answer`, which later boxes can read like any other output.

```markdown
### Which branch to start from? `question` {#branch-base}
> skippable: yes · other: yes

The current branch is not `master`.

**Options**
- [x] master — A fresh branch from master
- [ ] Current branch — Build on top of the work in progress
```

Every question with options also offers one more option, not written in the file: **I didn't understand the question — Explain it more and give me more examples, then ask again**. When it is picked, the agent explains the question in more detail, with more examples, and asks it again with the same options. It is offered last, never recommended, and it is not an answer: the box is done only when another option (or another answer) is given.

### Branches

A question can hold boxes: its **branches**, one per option. Each branch names its option with `option: <label>` (the label as written in **Options**). After the answer, the run goes into the branch of the chosen option, then on to the box after the question: the branches join again. An option with no branch goes straight on. A branch that needs several boxes is a `group`.

```markdown
### Which tests to run? `question` {#test-scope}

**Options**
- [x] The whole task — Every test the branch added or changed
- [ ] The whole project — The full suite
- [ ] Skip tests — Go on without tests

#### Tests of the whole task `gate` {#task-tests}
> option: The whole task · check: auto

#### Tests of the whole project `gate` {#project-tests}
> option: The whole project · check: auto
```

The editor draws a question as a diamond, its branches side by side below it, each arrow labelled with its option, joining below them.

## Decisions

A `decision` box is a choice the agent makes on its own: it checks something (runs a read-only command, compares files) and picks one of the **Options**, its outcomes. It never stops the run and never asks you; use a `question` for that. Its title is what it decides, its instructions say how to tell the outcomes apart, and the outcome picked is its output `#<box-id>.outcome`.

```markdown
### Would a PR into develop conflict? `decision` {#develop-conflict}

Run `git merge-tree --write-tree --name-only origin/develop <branch>`: exit code 0 means no conflict.

**Options**
- [x] No conflict — The merge is clean
- [ ] Conflict — Some files conflict

#### Solve the conflicts `group` {#solve}
> option: Conflict
```

Branches work as on a question: one box per outcome (`option: <label>`), joining again after the decision; an outcome with no branch goes straight on. A decision has at least two outcomes and no built-in "I didn't understand" option; `skippable`, `multiple` and `other` mean nothing on it. The editor draws it as a diamond like a question, in its own color.

## Box links

Every box has a **Copy link** (properties header, settings page, right click menu). It copies one line:

```
http://localhost:5190/workflows/?id=start-task&focus=review (box {#review} "Review" in /…/DevTools/apps/workflows/data/start-task.md, line 127)
```

The URL opens that box in the app; the rest says where it is in the file, so an agent can edit it from the link alone: open the file, find the heading that ends in `{#review}`.

## Shared blocks

A shared block is a normal workflow file. A `ref` box points at it:

```markdown
### Review `ref` {#review}
> use: code-review · check: subagent
```

Meta on the `ref` box overrides the block's root. **Unlink** in the editor replaces the `ref` box with a copy of the block's boxes, which are then local to this workflow (ids prefixed with the ref's id when they would clash).

## Layout block

The last thing in the file, an HTML comment so it does not show when the Markdown is rendered:

```markdown
<!-- workflow-layout
{
  "version": 1,
  "direction": "DOWN",
  "pinned": { "review": { "x": 420, "y": 960 } },
  "collapsed": ["setup"]
}
-->
```

- ELK lays everything out. `pinned` holds only the boxes you dragged by hand, keyed by id.
- Removing the block loses nothing but those hand positions and folds.

## Import rules

- Missing front matter → `workflow` from the file name, `strictness: guide`.
- `template: workflow` is added as the first front matter line when missing (and moved first when it is elsewhere).
- Unknown meta keys and unknown fields are kept as they are and shown in the editor as "unknown"; they are written back unchanged.
- A `Go to` / `repeat` / `use` that points at a missing id is an error shown on the box, and the file still opens.
