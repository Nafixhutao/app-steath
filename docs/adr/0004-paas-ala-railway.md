# A Railway-style PaaS, not shared hosting

The product direction changed from HTML/PHP shared hosting to a PaaS platform: the user connects a repository, the platform builds and deploys, then provides a URL and a database. We chose the Railway-like model (any application via Dockerfile/buildpack, managed database, volume) because it is the most coherent fit with the goal of hosting websites plus databases and is more realistic to build on containers plus a reverse proxy than on a serverless/edge platform. This decision supersedes ADR-0001.
