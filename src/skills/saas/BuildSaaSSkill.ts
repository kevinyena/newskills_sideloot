import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import type { BaseSkill, SkillContext } from '../BaseSkill.js';
import { callBedrockConverse } from '../runtime/bedrock.js';
import { callDirectAnthropic } from '../runtime/anthropic.js';
import { renderTemplate } from '../runtime/render.js';
import { searchMobbinScreens, type MobbinScreen } from '../runtime/mobbin.js';

export const BuildSaaSInputSchema = z.object({
  businessIdea: z.string().describe("Description détaillée de l'idée de SaaS à construire."),
  projectName: z.string().describe("Nom de code ou de marque souhaité pour le projet (ex: 'SaaSify')."),
  modelId: z.string().optional().describe("ID du modèle AWS Bedrock à utiliser (ex: 'us.anthropic.claude-3-5-sonnet-20241022-v2:0')."),
});

export type BuildSaaSInput = z.infer<typeof BuildSaaSInputSchema>;

export interface SaaSGeneratedFile {
  path: string;
  content: string;
}

export interface BuildSaaSOutput {
  projectName: string;
  projectSlug: string;
  files: SaaSGeneratedFile[];
  explanation: string;
  previewUrl: string;
  mobbinQueries?: string[];
  mobbinScreens?: MobbinScreen[];
  mobbinLandingQueries?: string[];
  mobbinAppQueries?: string[];
  mobbinLandingScreens?: MobbinScreen[];
  mobbinAppScreens?: MobbinScreen[];
}

interface ProgressState {
  status: 'generating' | 'completed' | 'failed';
  step: number;
  totalSteps: number;
  statusText: string;
  files: string[];
  mobbinQueries?: string[];
  mobbinScreens?: MobbinScreen[];
  mobbinLandingQueries?: string[];
  mobbinAppQueries?: string[];
  mobbinLandingScreens?: MobbinScreen[];
  mobbinAppScreens?: MobbinScreen[];
  error?: string;
}

function updateProgress(slug: string, state: ProgressState) {
  const projectDir = path.join(process.cwd(), 'public', 'saas-builds', slug);
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'progress.json'),
    JSON.stringify(state, null, 2),
    'utf-8'
  );
}

async function executeLLMStep(
  modelId: string,
  system: string,
  userMessage: string,
  toolName: string,
  tools: any[]
): Promise<any> {
  let response;
  if (modelId.startsWith('direct:')) {
    const directModelId = modelId.substring(7);
    console.log(`[BuildSaaS] Step Calling direct Anthropic model: ${directModelId}`);
    response = await callDirectAnthropic({
      system,
      userMessage,
      modelId: directModelId,
      tools,
      toolChoice: { tool: { name: toolName } },
    });
  } else {
    console.log(`[BuildSaaS] Step Calling Bedrock model: ${modelId}`);
    response = await callBedrockConverse({
      system,
      userMessage,
      modelId,
      tools,
      toolChoice: { tool: { name: toolName } },
    });
  }

  const stopReason = response.stopReason || response.stop_reason;
  console.log(`[BuildSaaS] Step complete. stopReason: ${stopReason}`);
  if (stopReason === 'max_tokens' || stopReason === 'maxTokens') {
    throw new Error("La génération du code a été interrompue car le modèle a dépassé sa limite maximale de tokens. Veuillez simplifier votre demande.");
  }

  const content = response.output?.message?.content;
  if (!content || !Array.isArray(content)) {
    throw new Error('Réponse vide ou format de message invalide.');
  }

  let toolUseBlock: any = null;
  for (const block of content) {
    if (block.toolUse) {
      toolUseBlock = block.toolUse;
      break;
    }
  }

  if (!toolUseBlock) {
    throw new Error(`L'assistant n'a pas appelé l'outil '${toolName}'.`);
  }

  return toolUseBlock.input;
}

export class BuildSaaSSkill implements BaseSkill<BuildSaaSInput, BuildSaaSOutput> {
  public readonly name = 'build_saas';
  public readonly description =
    'Conçoit et génère le code source complet d\'un SaaS fonctionnel et interactif à partir d\'une idée, en utilisant AWS Bedrock ou Claude Direct et l\'API Mobbin.';
  public readonly schema = BuildSaaSInputSchema;

  public readonly displayName = 'Build SaaS (Bedrock)';
  public readonly category = 'saas';
  public readonly order = 1;
  public readonly type = 'llm' as const;
  public readonly model = 'AWS Bedrock Claude';

  async execute(input: BuildSaaSInput, _ctx?: SkillContext): Promise<BuildSaaSOutput> {
    const slug = input.projectName
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'my-saas';

    const modelId = input.modelId || process.env.AWS_BEDROCK_MODEL || 'us.anthropic.claude-3-5-sonnet-20241022-v2:0';

    const projectDir = path.join(process.cwd(), 'public', 'saas-builds', slug);
    fs.mkdirSync(projectDir, { recursive: true });

    const totalSteps = 5;
    const progress: ProgressState = {
      status: 'generating',
      step: 1,
      totalSteps,
      statusText: "Étape 1/5 : Planification et conception de l'architecture...",
      files: [],
    };

    updateProgress(slug, progress);

    try {
      // --- ÉTAPE 1 : Planification & Mobbin Queries ---
      const planSystemPrompt = `Tu es un chef de projet tech d'élite et UI/UX designer. Tu DOIS concevoir en priorité absolue une Page d'Accueil / Homepage / Landing Page publique magnifique et immersive pour présenter le service. L'application ne doit PAS démarrer directement sur un tableau de bord (dashboard) d'administration générique ou une interface interne vide. Tu dois intégrer des fonctionnalités interactives orientées utilisateur final (par exemple : un système de réservation de coiffeur/barber, un catalogue de véhicules de prestige avec filtres et calculateur de prix de location, un menu de restaurant avec panier de commande interactif, etc.) directement accessibles depuis la page d'accueil ou via une navigation fluide.
CONTRÔLE DE LA TAILLE : L'application Single Page (SPA) doit être très compacte et ciblée pour ne pas dépasser la limite de tokens (max_tokens). Ne multiplie pas les vues ou les sections complexes (limite à : 1 Landing Page principale d'accueil et 1 ou 2 vues/modales fonctionnelles interactives). Si l'utilisateur demande des fonctionnalités secondaires comme une partie d'administration (admin panel), implémente-la sous la forme d'un simple onglet ou d'une modale contenant le strict minimum d'éléments interactifs.
Tu analyses l'idée de SaaS de l'utilisateur, conçois l'architecture de la Single Page Application (SPA), définis le concept, les fonctionnalités clés, le thème visuel, et les routes d'API backend nécessaires.
Tu DOIS également proposer des requêtes en anglais très descriptives pour rechercher des captures d'écran de designs web de classe mondiale sur l'API Mobbin :
- 1 ou 2 requêtes ciblant spécifiquement des Landing Pages / Pages d'accueil (ex: "SaaS landing page with modern dashboard preview", "payment gateway home page dark mode").
- 2 ou 3 requêtes ciblant spécifiquement l'interface interne de l'application, comme le Dashboard et les Features (ex: "SaaS analytics dashboard neon charts", "kanban board workflow editor minimal interface").`;

      const planUserMessage = `Conçois le plan d'architecture du SaaS suivant :
Nom du projet : ${input.projectName}
Idée business : ${input.businessIdea}

Tu DOIS appeler l'outil 'save_plan' avec le nom final, tes explications (en Markdown), ainsi que les requêtes spécifiques pour les Landing Pages et l'Application.`;

      const planTools = [
        {
          toolSpec: {
            name: 'save_plan',
            description: 'Enregistre le plan d\'architecture et de design du SaaS, ainsi que les requêtes de recherche de design.',
            inputSchema: {
              json: {
                type: 'object',
                properties: {
                  projectName: { type: 'string', description: 'Nom de projet final' },
                  explanation: { type: 'string', description: 'Explications de fonctionnement, choix techniques et d\'UI/UX (Markdown)' },
                  mobbinLandingQueries: {
                    type: 'array',
                    items: { type: 'string', description: 'Requête de recherche en anglais pour une page d\'accueil / landing (ex: "SaaS landing page with modern features", "expense app home page dark theme")' },
                    description: 'Génère 1 ou 2 requêtes en anglais pour trouver des références de landing page.'
                  },
                  mobbinAppQueries: {
                    type: 'array',
                    items: { type: 'string', description: 'Requête de recherche en anglais pour le dashboard et les fonctionnalités de l\'application (ex: "SaaS dashboard with neon charts", "kanban board task editor interface")' },
                    description: 'Génère 2 ou 3 requêtes en anglais pour trouver des références de l\'application (dashboard, features).'
                  }
                },
                required: ['projectName', 'explanation', 'mobbinLandingQueries', 'mobbinAppQueries'],
              },
            },
          },
        },
      ];

      const planResult = await executeLLMStep(modelId, planSystemPrompt, planUserMessage, 'save_plan', planTools);
      const finalProjectName = planResult.projectName || input.projectName;
      const explanation = planResult.explanation;
      const mobbinLandingQueries = planResult.mobbinLandingQueries || [];
      const mobbinAppQueries = planResult.mobbinAppQueries || [];

      // Query Mobbin API for Landing Page screenshots
      let mobbinLandingScreens: MobbinScreen[] = [];
      if (mobbinLandingQueries.length > 0) {
        progress.statusText = "Étape 1/5 : Recherche de designs de landing page sur Mobbin...";
        progress.mobbinLandingQueries = mobbinLandingQueries;
        updateProgress(slug, progress);

        try {
          for (const query of mobbinLandingQueries) {
            const screens = await searchMobbinScreens(query, 'web', 2);
            mobbinLandingScreens = mobbinLandingScreens.concat(screens);
          }

          // Deduplicate
          const seen = new Set();
          mobbinLandingScreens = mobbinLandingScreens.filter(s => {
            const duplicate = seen.has(s.id);
            seen.add(s.id);
            return !duplicate && s.image_url;
          });

          progress.mobbinLandingScreens = mobbinLandingScreens;
          updateProgress(slug, progress);
        } catch (mobbinErr) {
          console.error("[BuildSaaS] Mobbin landing query failed, proceeding:", mobbinErr);
        }
      }

      // Query Mobbin API for App Page screenshots
      let mobbinAppScreens: MobbinScreen[] = [];
      if (mobbinAppQueries.length > 0) {
        progress.statusText = "Étape 1/5 : Recherche de designs d'application (dashboard & features) sur Mobbin...";
        progress.mobbinAppQueries = mobbinAppQueries;
        updateProgress(slug, progress);

        try {
          for (const query of mobbinAppQueries) {
            const screens = await searchMobbinScreens(query, 'web', 2);
            mobbinAppScreens = mobbinAppScreens.concat(screens);
          }

          // Deduplicate
          const seen = new Set();
          mobbinAppScreens = mobbinAppScreens.filter(s => {
            const duplicate = seen.has(s.id);
            seen.add(s.id);
            return !duplicate && s.image_url;
          });

          progress.mobbinAppScreens = mobbinAppScreens;
          updateProgress(slug, progress);
        } catch (mobbinErr) {
          console.error("[BuildSaaS] Mobbin app query failed, proceeding:", mobbinErr);
        }
      }

      // Format Mobbin context for LLM prompts
      let mobbinContext = '';
      const totalScreens = [...mobbinLandingScreens, ...mobbinAppScreens];
      if (totalScreens.length > 0) {
        mobbinContext = `\nVoici des captures d'écran de références design réelles issues d'applications web de classe mondiale trouvées sur Mobbin :\n`;
        if (mobbinLandingScreens.length > 0) {
          mobbinContext += `\n[Références Landing Page / Page d'accueil] :\n` +
            mobbinLandingScreens.map(s => `- Application : "${s.app_name}" (Capture d'écran landing page : ${s.image_url} )`).join('\n');
        }
        if (mobbinAppScreens.length > 0) {
          mobbinContext += `\n[Références Interface Interne / Dashboard & Features] :\n` +
            mobbinAppScreens.map(s => `- Application : "${s.app_name}" (Capture d'écran app : ${s.image_url} )`).join('\n');
        }
        mobbinContext += `\nInspire-toi de l'esthétique premium de ces applications (choix de couleurs modernes, contrastes élevés, structures épurées, effets de profondeur/glassmorphism, typographies équilibrées) pour que le code que tu vas générer ressemble à un produit fini professionnel de niveau international.`;
      }

      // --- ÉTAPE 2 : index.html ---
      progress.step = 2;
      progress.statusText = "Étape 2/5 : Génération du fichier index.html...";
      updateProgress(slug, progress);

      const htmlSystemPrompt = `Tu es un développeur Frontend d'élite. Tu DOIS toujours concevoir et générer une Landing Page / Page d'accueil publique complète, esthétique et extrêmement travaillée comme vue par défaut de l'application. Elle doit comporter une Hero section percutante, une section de présentation des fonctionnalités et les pages ou modales interactives orientées utilisateur final (comme une prise de rendez-vous de coiffeur, un système de réservation, etc.) de manière interactive sans placeholders ni tableau de bord d'administration vide. Tu écris le fichier 'index.html' (structure HTML5 sémantique propre, polices Google Fonts, icônes FontAwesome, styles importés de style.css, et scripts importés de app.js). 
INSPIRATION MOBBIN & COPYCAT : Tu dois étudier très attentivement les captures d'écran Mobbin fournies. Identifie la meilleure référence design de la liste (par exemple, un design primé comme Attio, Fresha ou Hims) et reproduis extrêmement fidèlement sa structure de mise en page, sa hiérarchie de sections, son agencement de cartes et ses flux d'interaction (faire un véritable copycat de qualité professionnelle internationale). Utilise de vraies images Unsplash ciblées et des icônes précises qui reproduisent les mêmes illustrations et graphismes que sur les visuels de référence.
CRITIQUE : Pour éviter de dépasser la limite stricte de tokens de réponse (max_tokens), ton code HTML doit être extrêmement concis, condensé et sans fioritures de balisage. Limite au maximum le nombre de sections. Ne répète jamais d'éléments semblables (maximum 2 items pour les listes ou grilles). L'ensemble de l'HTML ne doit pas dépasser 120-150 lignes. Le code doit rester 100% fonctionnel et propre.`;
      const htmlUserMessage = `Génère le fichier 'index.html' complet pour le SaaS '${finalProjectName}' en te basant sur le plan :
${explanation}
${mobbinContext}

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const fileTools = [
        {
          toolSpec: {
            name: 'write_file_content',
            description: 'Enregistre le contenu complet du fichier généré.',
            inputSchema: {
              json: {
                type: 'object',
                properties: {
                  content: { type: 'string', description: 'Contenu complet du fichier' },
                },
                required: ['content'],
              },
            },
          },
        },
      ];

      const htmlResult = await executeLLMStep(modelId, htmlSystemPrompt, htmlUserMessage, 'write_file_content', fileTools);
      const htmlContent = htmlResult.content;
      fs.writeFileSync(path.join(projectDir, 'index.html'), htmlContent, 'utf-8');
      progress.files.push('index.html');
      updateProgress(slug, progress);

      // --- ÉTAPE 3 : style.css ---
      progress.step = 3;
      progress.statusText = "Étape 3/5 : Génération du fichier style.css...";
      updateProgress(slug, progress);

      const cssSystemPrompt = `Tu es un UI/UX designer et développeur CSS d'élite. Tu écris le fichier 'style.css' avec des variables CSS, un design moderne/sombre ou premium adapté au service, des animations fluides (effets au survol, transitions douces), du glassmorphism et une charte graphique d'exception. Concentre-toi tout particulièrement sur la mise en page de la Landing Page (sections Hero, cartes de services interactives, boutons d'appel à l'action avec micro-animations, formulaires de réservation stylisés).
INSPIRATION MOBBIN & COPYCAT : Ton style doit reproduire à la perfection l'esthétique des meilleures captures d'écran de référence Mobbin (palettes de couleurs harmonieuses, contrastes précis, bordures fines translucides, ombres portées subtiles, espacements et rembourrages aérés, arrondis modernes, animations interactives fluides et micro-transitions). Fais un véritable travail de copycat du rendu visuel de ces designs de classe mondiale afin que le résultat final ne ressemble pas à un site codé rapidement mais à une production de studio premium internationale.
CRITIQUE : Pour éviter de dépasser la limite stricte de tokens de réponse (max_tokens), ton CSS doit être ultra-compact et synthétique. Écris un style global avec des classes utilitaires réutilisables. Ne crée pas de styles spécifiques et détaillés pour chaque composant ou section ; à la place, utilise des règles de mise en page CSS simples (Grid/Flex) partagées. Évite toute répétition et tout commentaire. Le fichier complet de style ne doit pas dépasser 130-150 lignes. Pas de placeholders, le code doit être 100% complet et propre.`;
      const cssUserMessage = `Génère le fichier 'style.css' complet pour le SaaS '${finalProjectName}'.
Plan de design :
${explanation}
${mobbinContext}

Fichier index.html pour référence :
\`\`\`html
${htmlContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const cssResult = await executeLLMStep(modelId, cssSystemPrompt, cssUserMessage, 'write_file_content', fileTools);
      const cssContent = cssResult.content;
      fs.writeFileSync(path.join(projectDir, 'style.css'), cssContent, 'utf-8');
      progress.files.push('style.css');
      updateProgress(slug, progress);

      // --- ÉTAPE 4 : app.js ---
      progress.step = 4;
      progress.statusText = "Étape 4/5 : Génération du fichier app.js...";
      updateProgress(slug, progress);

      const jsSystemPrompt = `Tu es un développeur JavaScript Frontend d'élite. Tu écris le script 'app.js' interactif qui gère le DOM de index.html et fait des appels fetch vers l'API backend (toutes les requêtes relatives doivent commencer par 'api/', ex: fetch('api/items')). Pas de placeholders, le code doit être 100% complet.
CRITIQUE : Pour éviter de dépasser la limite de tokens (max_tokens), écris du JS extrêmement court, sans commentaires ni fonctions verbeuses. Utilise des flèches directionnelles, écris de façon condensée et réutilise les fonctions. Le fichier JS complet ne doit pas dépasser 150-180 lignes.`;
      const jsUserMessage = `Génère le fichier 'app.js' complet pour le SaaS '${finalProjectName}'.
Plan technique :
${explanation}

Fichier index.html :
\`\`\`html
${htmlContent}
\`\`\`

Fichier style.css :
\`\`\`css
${cssContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const jsResult = await executeLLMStep(modelId, jsSystemPrompt, jsUserMessage, 'write_file_content', fileTools);
      const jsContent = jsResult.content;
      fs.writeFileSync(path.join(projectDir, 'app.js'), jsContent, 'utf-8');
      progress.files.push('app.js');
      updateProgress(slug, progress);

      // --- ÉTAPE 5 : api.js ---
      progress.step = 5;
      progress.statusText = "Étape 5/5 : Génération du fichier api.js...";
      updateProgress(slug, progress);

      const apiSystemPrompt = `Tu es un développeur Backend Node.js d'élite. Tu écris le script backend 'api.js' (ESM module) qui exporte par défaut une fonction handler de type Express : \`export default function handler(req, res)\`. Ce handler gère un état en mémoire et répond aux requêtes fetch de app.js. Le corps de la requête JSON (req.body) est pré-parsé par le serveur principal. Pas de placeholders, le code doit être 100% complet. Écris du code compact, propre, sans commentaires inutiles.`;
      const apiUserMessage = `Génère le fichier 'api.js' complet pour le SaaS '${finalProjectName}'.
Plan technique :
${explanation}

Fichier app.js (qui appelle ton API) :
\`\`\`javascript
${jsContent}
\`\`\`

Fichier index.html pour référence :
\`\`\`html
${htmlContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const apiResult = await executeLLMStep(modelId, apiSystemPrompt, apiUserMessage, 'write_file_content', fileTools);
      const apiContent = apiResult.content;
      fs.writeFileSync(path.join(projectDir, 'api.js'), apiContent, 'utf-8');
      progress.files.push('api.js');

      // Complete!
      progress.status = 'completed';
      progress.statusText = "Génération complétée avec succès !";
      updateProgress(slug, progress);

      const previewUrl = `/saas-builds/${slug}/index.html`;

      return {
        projectName: finalProjectName,
        projectSlug: slug,
        files: [
          { path: 'index.html', content: htmlContent },
          { path: 'style.css', content: cssContent },
          { path: 'app.js', content: jsContent },
          { path: 'api.js', content: apiContent },
        ],
        explanation,
        previewUrl,
        mobbinLandingQueries,
        mobbinAppQueries,
        mobbinLandingScreens,
        mobbinAppScreens,
      };
    } catch (err) {
      progress.status = 'failed';
      progress.statusText = `Erreur : ${(err as Error).message}`;
      progress.error = (err as Error).message;
      updateProgress(slug, progress);
      throw err;
    }
  }
}
