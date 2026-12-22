import { PresetKey, StructureBlueprint } from '../types';

const DEFAULT_IGNORE = [
  '.git',
  '.groupgit',
  '.vscode',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  'coverage',
  '__pycache__',
  '.venv',
];

const DEFAULT_ROOT_FILES = [
  'README.md',
  'LICENSE',
  '.gitignore',
  '.env.example',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'tsconfig.json',
  'pom.xml',
  'build.gradle',
  'settings.gradle',
  'docker-compose.yml',
  'Dockerfile',
];

export const STRUCTURE_PRESETS: Record<PresetKey, StructureBlueprint> = {
  mvc: {
    version: '1.0',
    preset: 'mvc',
    description: 'Classic Model-View-Controller (MVC) web app structure.',
    directories: [
      {
        path: 'src/controllers',
        description: 'Request handlers and route logic (e.g., userController.ts)',
        fileHints: ['controller', 'handler', 'ctrl'],
        extensions: ['.ts', '.js', '.py', '.java'],
      },
      {
        path: 'src/models',
        description: 'Database schemas, entities, and data models (e.g., User.ts)',
        fileHints: ['model', 'schema', 'entity', 'dto'],
        extensions: ['.ts', '.js', '.py', '.java'],
      },
      {
        path: 'src/views',
        description: 'Templates, pages, and UI views (e.g., index.ejs, Home.tsx)',
        fileHints: ['view', 'page', 'template', 'layout'],
        extensions: ['.ejs', '.hbs', '.html', '.tsx', '.jsx', '.css'],
      },
      {
        path: 'src/routes',
        description: 'URL route definitions mapping endpoints to controllers',
        fileHints: ['route', 'router'],
        extensions: ['.ts', '.js', '.py'],
      },
      {
        path: 'src/utils',
        description: 'Shared helpers, validators, and utility functions',
        fileHints: ['util', 'helper', 'config', 'middleware'],
        extensions: ['.ts', '.js', '.py'],
      },
      {
        path: 'public',
        description: 'Static assets such as images, icons, and stylesheets',
        fileHints: ['style', 'logo', 'icon', 'asset'],
        extensions: ['.css', '.png', '.jpg', '.jpeg', '.svg', '.ico'],
      },
      {
        path: 'tests',
        description: 'Automated unit and integration tests',
        fileHints: ['test', 'spec'],
        extensions: ['.ts', '.js', '.py', '.java'],
      },
    ],
    allowedRootFiles: [...DEFAULT_ROOT_FILES, 'app.js', 'app.ts', 'server.js', 'server.ts', 'index.js', 'index.ts'],
    ignore: DEFAULT_IGNORE,
  },

  'react-node': {
    version: '1.0',
    preset: 'react-node',
    description: 'Full-stack React frontend + Node/Express backend monorepo.',
    directories: [
      {
        path: 'client/src/components',
        description: 'Reusable React UI components (e.g., Navbar.tsx, Button.jsx)',
        fileHints: ['component', 'button', 'navbar', 'modal', 'card', 'header', 'footer'],
        extensions: ['.tsx', '.jsx', '.css', '.module.css'],
      },
      {
        path: 'client/src/pages',
        description: 'Top-level React page views (e.g., LoginPage.tsx, Dashboard.jsx)',
        fileHints: ['page', 'screen', 'view', 'dashboard', 'home', 'login'],
        extensions: ['.tsx', '.jsx'],
      },
      {
        path: 'client/src/services',
        description: 'Frontend API client helpers and hooks',
        fileHints: ['api', 'client', 'hook', 'fetch'],
        extensions: ['.ts', '.js'],
      },
      {
        path: 'server/src/routes',
        description: 'Express/Node API route definitions',
        fileHints: ['route', 'router'],
        extensions: ['.ts', '.js'],
      },
      {
        path: 'server/src/controllers',
        description: 'Backend request handlers and business logic',
        fileHints: ['controller', 'service', 'handler'],
        extensions: ['.ts', '.js'],
      },
      {
        path: 'server/src/models',
        description: 'Database models and schemas (Mongoose, Prisma, Sequelize)',
        fileHints: ['model', 'schema', 'entity'],
        extensions: ['.ts', '.js', '.prisma'],
      },
      {
        path: 'shared',
        description: 'Types and constants shared between client and server',
        fileHints: ['type', 'constant', 'shared', 'interface'],
        extensions: ['.ts', '.js', '.json'],
      },
    ],
    allowedRootFiles: [...DEFAULT_ROOT_FILES],
    ignore: DEFAULT_IGNORE,
  },

  'spring-boot': {
    version: '1.0',
    preset: 'spring-boot',
    description: 'Standard Java Spring Boot layered architecture.',
    directories: [
      {
        path: 'src/main/java/controller',
        description: 'REST/Web @Controller and @RestController classes',
        fileHints: ['controller', 'resource'],
        extensions: ['.java'],
      },
      {
        path: 'src/main/java/service',
        description: 'Business logic @Service classes',
        fileHints: ['service'],
        extensions: ['.java'],
      },
      {
        path: 'src/main/java/repository',
        description: 'Spring Data @Repository interfaces',
        fileHints: ['repository', 'repo', 'dao'],
        extensions: ['.java'],
      },
      {
        path: 'src/main/java/model',
        description: 'JPA @Entity models and DTOs',
        fileHints: ['model', 'entity', 'dto'],
        extensions: ['.java'],
      },
      {
        path: 'src/main/resources',
        description: 'application.properties / application.yml and static templates',
        fileHints: ['application', 'config', 'properties'],
        extensions: ['.properties', '.yml', '.yaml', '.html', '.sql'],
      },
      {
        path: 'src/test/java',
        description: 'JUnit / Spring Boot tests',
        fileHints: ['test'],
        extensions: ['.java'],
      },
    ],
    allowedRootFiles: [...DEFAULT_ROOT_FILES, 'mvnw', 'mvnw.cmd', 'gradlew', 'gradlew.bat'],
    ignore: DEFAULT_IGNORE,
  },

  custom: {
    version: '1.0',
    preset: 'custom',
    description: 'Minimal custom team layout — edit .groupgit/structure.json to fit your project.',
    directories: [
      {
        path: 'src',
        description: 'Main application source code',
        fileHints: ['app', 'main', 'index'],
      },
      {
        path: 'docs',
        description: 'Project documentation, diagrams, and meeting notes',
        fileHints: ['doc', 'spec', 'diagram', 'report'],
        extensions: ['.md', '.pdf', '.png', '.svg'],
      },
      {
        path: 'tests',
        description: 'Automated test files',
        fileHints: ['test', 'spec'],
      },
    ],
    allowedRootFiles: [...DEFAULT_ROOT_FILES],
    ignore: DEFAULT_IGNORE,
  },
};

export const PRESET_QUICK_PICK_ITEMS: Array<{
  key: PresetKey;
  label: string;
  description: string;
}> = [
  {
    key: 'mvc',
    label: 'MVC (Models / Views / Controllers)',
    description: 'src/controllers, src/models, src/views, src/routes, public, tests',
  },
  {
    key: 'react-node',
    label: 'React + Node Full-Stack',
    description: 'client/src/{components,pages,services}, server/src/{routes,controllers,models}',
  },
  {
    key: 'spring-boot',
    label: 'Java Spring Boot',
    description: 'src/main/java/{controller,service,repository,model}, src/main/resources',
  },
  {
    key: 'custom',
    label: 'Custom Starter Blueprint',
    description: 'Simple src/, docs/, tests/ starter you can customize',
  },
];
