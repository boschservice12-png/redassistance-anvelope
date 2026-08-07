<?php

namespace App\Repository;

use App\Entity\Tenant;
use App\Entity\TireSet;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

class TireSetRepository extends ServiceEntityRepository
{
    public function __construct(ManagerRegistry $registry)
    {
        parent::__construct($registry, TireSet::class);
    }

    /** @return TireSet[] */
    public function findByTenant(Tenant $t): array
    {
        return $this->findBy(['tenant' => $t]);
    }
}
