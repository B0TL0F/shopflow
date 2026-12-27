# ShopFlow

A small online shop (React UI, three Node.js APIs, PostgreSQL) used to learn DevSecOps on Azure Kubernetes Service.

![Architecture](docs/architecture.png)

- **Run it locally:** `docker compose up --build`, then open http://localhost:8080
- **Build the platform:** follow [docs/ShopFlow-DevSecOps-Guide.pdf](docs/ShopFlow-DevSecOps-Guide.pdf)

| Folder | Contents |
|---|---|
| `services/` | UI and APIs, each with a Dockerfile and tests |
| `helm/shopflow/` | Chart for the whole shop, one values file per environment |
| `platform/` | Monitoring, ingress and security settings |
| `.github/workflows/` | build, release, deploy and rollback pipelines |
| `terraform/` | Azure resources |
| `argocd/` | GitOps |
