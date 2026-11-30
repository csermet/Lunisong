# Contributing

Issues and pull requests are welcome.

This repository is exported from the project's private development repository, one way: its
`main` changes only with an export (one commit per release). A pull request is reviewed here,
applied there by hand with you as its author, and comes back with the next export; the pull
request is then closed with a link to that commit.

- Run the checks in the README before opening a pull request; CI runs the same ones.
- Keep the contracts additive: `packages/schemas` and `packages/protocol` are shared with a
  server that is not in this repository, and a breaking change there breaks deployed clients.
- Test documents and vectors use invented words only: never paste a real lyric line into a
  fixture.
- The lyrics view (`packages/view`) arrives compiled and takes no pull requests; report what it
  does wrong as an issue.

## Rights in a contribution

The official builds combine this source with a closed part (`packages/view`, see
`LICENSE-EXCEPTION.md`), so the project has to be free to license every line of it again. A pull
request is accepted only if its description carries this sentence, unchanged:

> I wrote this contribution myself, or otherwise have the right to grant the following, and I
> grant Caner Sermet a perpetual, worldwide, irrevocable, royalty-free licence to use, copy,
> modify, sublicense and relicense it under any terms, including closed ones.

Without it the pull request is closed unmerged. The contribution is also published here under
GPL-3.0-only, like the rest of this repository.
