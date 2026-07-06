import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';

const router = Router();
const specsDir = path.join(__dirname, '../../../data/specs');

// 确保目录存在
if (!fs.existsSync(specsDir)) {
  fs.mkdirSync(specsDir, { recursive: true });
}

// GET /api/spec - 获取所有Spec列表
router.get('/', (req: Request, res: Response) => {
  try {
    const files = fs.readdirSync(specsDir);
    const specs = files
      .filter(file => file.endsWith('.json'))
      .map(file => {
        const content = fs.readFileSync(path.join(specsDir, file), 'utf-8');
        return JSON.parse(content);
      });
    res.json(specs);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch specs' });
  }
});

// GET /api/spec/:id - 获取单个Spec
router.get('/:id', (req: Request, res: Response) => {
  try {
    const specPath = path.join(specsDir, `${req.params.id}.json`);
    if (!fs.existsSync(specPath)) {
      return res.status(404).json({ error: 'Spec not found' });
    }
    const content = fs.readFileSync(specPath, 'utf-8');
    const spec = JSON.parse(content);
    res.json(spec);
  } catch (error) {
    console.error('Error fetching spec:', error);
    res.status(500).json({ error: 'Failed to fetch spec' });
  }
});

// POST /api/spec - 创建新Spec
router.post('/', (req: Request, res: Response) => {
  try {
    const spec = req.body;
    spec.id = spec.id || uuidv4();
    spec.createdAt = new Date().toISOString();
    spec.updatedAt = new Date().toISOString();
    
    const specPath = path.join(specsDir, `${spec.id}.json`);
    fs.writeFileSync(specPath, JSON.stringify(spec, null, 2));
    
    res.status(201).json(spec);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create spec' });
  }
});

// PUT /api/spec/:id - 更新Spec
router.put('/:id', (req: Request, res: Response) => {
  try {
    const specPath = path.join(specsDir, `${req.params.id}.json`);
    if (!fs.existsSync(specPath)) {
      return res.status(404).json({ error: 'Spec not found' });
    }
    
    const spec = req.body;
    spec.id = req.params.id;
    spec.updatedAt = new Date().toISOString();
    
    fs.writeFileSync(specPath, JSON.stringify(spec, null, 2));
    res.json(spec);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update spec' });
  }
});

// DELETE /api/spec/:id - 删除Spec
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const specPath = path.join(specsDir, `${req.params.id}.json`);
    if (!fs.existsSync(specPath)) {
      return res.status(404).json({ error: 'Spec not found' });
    }
    
    fs.unlinkSync(specPath);
    res.json({ message: 'Spec deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete spec' });
  }
});

export default router;
