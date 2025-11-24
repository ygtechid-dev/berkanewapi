const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// GET all funding
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('project_investor_funding')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang),
        investor:investor_id (nama_investor)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create funding
router.post('/', async (req, res) => {
  try {
    const { project_id, investor_id, jumlah_investasi, metode_transfer } = req.body;

    // Validasi required fields
    if (!project_id || !investor_id || !jumlah_investasi) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Check if project exists
    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', project_id)
      .single();

    if (projectError || !project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Check funding limits
    if (jumlah_investasi < project.min_funding_per_investor) {
      return res.status(400).json({ 
        error: `Minimum investment is ${project.min_funding_per_investor}` 
      });
    }

    // Create funding record
    const fundingData = {
      project_id,
      investor_id,
      jumlah_investasi,
      metode_transfer: metode_transfer || 'Transfer Bank',
      tanggal_investasi: new Date().toISOString().split('T')[0],
      status_transfer: 'PENDING'
    };

    const { data, error } = await supabase
      .from('project_investor_funding')
      .insert(fundingData)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json({ 
      data,
      message: 'Funding submitted successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT confirm funding transfer
router.put('/:id/confirm', async (req, res) => {
  try {
    const { status_transfer } = req.body;

    if (!['CONFIRMED', 'REJECTED'].includes(status_transfer)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const { data, error } = await supabase
      .from('project_investor_funding')
      .update({ 
        status_transfer,
        tanggal_transfer: new Date().toISOString().split('T')[0]
      })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      message: `Funding ${status_transfer.toLowerCase()} successfully`
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;